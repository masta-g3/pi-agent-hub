import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createConnection, createServer, type AddressInfo } from "node:net";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import { sendSessionMessage } from "../src/app/session-interaction.js";
import { createWebServer, type WebServerDeps } from "../src/web/server.js";
import {
  IMAGE_FRAME_CAP, IMAGE_REPLY_TYPE, IMAGES_UNAVAILABLE, INTERACTION_BYTE_CAP, imageDimensions, imageReplyError, interactionSocketPath,
  parseInteractionRequest, requestSessionInteraction, type InteractionRequest, type ReplyImage, type PiModelInfo, type SessionInteractionState,
} from "../src/core/session-interaction.js";
import { managedSession } from "./helpers.js";

// Synthetic images: valid headers, filler bytes, and the format's end marker.
function png(width: number, height: number, filler = 8): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", Buffer.alloc(filler, 7)), Buffer.from("0000000049454e44ae426082", "hex")]);
}
function jpeg(width: number, height: number, filler = 8): Buffer {
  const app = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app, sof, Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]), Buffer.alloc(filler, 0x11), Buffer.from([0xff, 0xd9])]);
}
function webp(width: number, height: number): Buffer {
  const bits = (width - 1) | ((height - 1) << 14);
  const data = Buffer.alloc(10); data[0] = 0x2f; data.writeUInt32LE(bits >>> 0, 1);
  const chunk = Buffer.concat([Buffer.from("VP8L", "latin1"), Buffer.from([10, 0, 0, 0]), data]);
  const riff = Buffer.alloc(8); riff.write("RIFF", 0, "latin1"); riff.writeUInt32LE(4 + chunk.length, 4);
  return Buffer.concat([riff, Buffer.from("WEBP", "latin1"), chunk]);
}
const image = (bytes: Buffer, mimeType: ReplyImage["mimeType"] = "image/png"): ReplyImage => ({ mimeType, data: bytes.toString("base64") });
const TINY = image(png(2, 2, 8));
// A normal screenshot is far above the ordinary 256 KiB bridge frame.
const SCREENSHOT = image(png(1920, 1080, 900 * 1024));
const VISION: PiModelInfo = { provider: "p", id: "vision", input: ["text", "image"] };
const TEXT_ONLY: PiModelInfo = { provider: "p", id: "text", input: ["text"] };

test("headers give dimensions only for complete images of the claimed type", () => {
  assert.deepEqual(imageDimensions(png(1920, 1080), "image/png"), { width: 1920, height: 1080 });
  assert.deepEqual(imageDimensions(jpeg(640, 480), "image/jpeg"), { width: 640, height: 480 });
  assert.deepEqual(imageDimensions(webp(300, 200), "image/webp"), { width: 300, height: 200 });
  assert.equal(imageDimensions(png(4, 4).subarray(0, 48), "image/png"), undefined, "truncated");
  assert.equal(imageDimensions(png(4, 4), "image/jpeg"), undefined, "wrong type");
  assert.equal(imageDimensions(jpeg(4, 4).subarray(0, 30), "image/jpeg"), undefined);
  assert.equal(imageDimensions(webp(4, 4).subarray(0, 28), "image/webp"), undefined);
  assert.equal(imageDimensions(png(0, 4), "image/png"), undefined);
  // Declared lengths must tile the file: a chunk or segment that runs past the end, or a missing data chunk, fails.
  const longChunk = png(4, 4, 16); longChunk.writeUInt32BE(1_000, 33);
  assert.equal(imageDimensions(longChunk, "image/png"), undefined, "IDAT past the end");
  const noData = png(4, 4, 16); noData.write("tEXt", 37, "latin1");
  assert.equal(imageDimensions(noData, "image/png"), undefined, "no IDAT");
  assert.equal(imageDimensions(Buffer.concat([jpeg(4, 4).subarray(0, 39), Buffer.from([0xff, 0xd9])]), "image/jpeg"), undefined, "no scan");
  const shortSof = jpeg(4, 4); shortSof.writeUInt16BE(400, 22);
  assert.equal(imageDimensions(shortSof, "image/jpeg"), undefined, "frame segment past the end");
  assert.equal(imageDimensions(png(4, 4, 0), "image/png"), undefined, "empty IDAT");
  assert.equal(imageDimensions(jpeg(4, 4, 0), "image/jpeg"), undefined, "scan header then EOI");
  const longWebp = webp(4, 4); longWebp.writeUInt32LE(40, 16);
  assert.equal(imageDimensions(longWebp, "image/webp"), undefined, "chunk past the end");
});

test("image replies refuse every malformed caption, image and bound before dispatch", () => {
  const ok = imageReplyError("look", [TINY, image(jpeg(8, 8), "image/jpeg"), image(webp(8, 8), "image/webp"), SCREENSHOT]);
  assert.equal(ok, undefined);
  const cases: [unknown, unknown, RegExp][] = [
    ["", [TINY], /caption/], [" \n", [TINY], /caption/], [3, [TINY], /caption/],
    ["/skill:review", [TINY], /slash/], ["  \n/compact", [TINY], /slash/], ["x".repeat(64 * 1024 + 1), [TINY], /64 KiB/],
    ["look", [], /one to four/], ["look", [TINY, TINY, TINY, TINY, TINY], /one to four/], ["look", TINY, /one to four/],
    ["look", [{ ...TINY, mimeType: "image/gif" }], /PNG, JPEG and WebP/], ["look", [{ ...TINY, mimeType: "IMAGE/PNG" }], /PNG, JPEG and WebP/], ["look", [{ ...TINY, name: "x.png" }], /Invalid image/],
    ["look", [{ mimeType: "image/png" }], /Invalid image/], ["look", [{ ...TINY, data: TINY.data.replace(/=*$/u, "") + "!" }], /base64/],
    ["look", [{ ...TINY, data: TINY.data.slice(0, -4) }], /incomplete/], ["look", [{ ...TINY, data: "" }], /base64/],
    ["look", [{ ...TINY, data: ` ${TINY.data}` }], /base64/], ["look", [image(png(2, 2), "image/webp")], /incomplete|claims/],
    ["look", [image(png(5000, 4000))], /16 megapixels/], ["look", [image(png(8, 8, 1024 * 1024))], /1 MiB/],
  ];
  for (const [text, images, error] of cases) assert.match(imageReplyError(text, images) ?? "", error, JSON.stringify(text).slice(0, 30));
  // Four images just under 1 MiB each fit the 4 MiB total.
  const big = image(png(8, 8, 1024 * 1024 - 100));
  assert.equal(imageReplyError("look", [big, big, big, big]), undefined);
  const base = { version: 1, id: "r", managedId: "m", piSessionId: "p", instanceId: "i", kind: "send-images", text: "look", images: [TINY], delivery: "send" };
  assert.ok(parseInteractionRequest(base));
  assert.equal(parseInteractionRequest({ ...base, delivery: "queue" }), undefined);
  assert.equal(parseInteractionRequest({ ...base, text: "/x" }), undefined);
  // An incompatible write never carries images.
  assert.equal(parseInteractionRequest({ ...base, kind: "send-message" }), undefined);
});

async function bridge(overrides: Partial<InteractionAdapter> = {}) {
  const dir = await mkdtemp("/tmp/hc-img.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const bus = new EventEmitter();
  let model: PiModelInfo | undefined = VISION;
  let idle = true;
  const sent: { content: unknown; options: unknown }[] = [];
  const adapter: InteractionAdapter = {
    managedId: "managed", piSessionId: "pi", env,
    events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
    getPiSessionId: () => "pi", getBranch: () => [], isIdle: () => idle, hasPendingMessages: () => false,
    getEditorText: () => "", setEditorText() {}, compacting: () => false, uiPromptOpen: () => false, getCommands: () => [{ name: "look", source: "extension" }],
    sendUserMessage(content, options) { sent.push({ content, options }); },
    abort() {}, compact() {}, reload() {}, listModels: () => ({ current: model, models: [] }), async setModel() { return true; }, setThinkingLevel() {},
    ...overrides,
  };
  const server = await startSessionInteraction(adapter);
  return {
    env, server, sent, adapter,
    setModel(value: PiModelInfo | undefined) { model = value; },
    setIdle(value: boolean) { idle = value; },
    request(body: Record<string, unknown>, id: string = crypto.randomUUID()) { return requestSessionInteraction({ ...server.target, version: 1, id, ...body } as InteractionRequest, env); },
    async close() { await server.close(); await rm(dir, { recursive: true, force: true }); },
  };
}

/** Writes raw bytes to the bridge and reports whether it answered or just closed. */
function raw(path: string, frames: (string | Buffer)[], gapMs = 0): Promise<string | "closed"> {
  return new Promise((resolve) => {
    const socket = createConnection(path);
    let reply = "";
    socket.on("connect", async () => {
      for (const frame of frames) { if (socket.destroyed) break; socket.write(frame); if (gapMs) await new Promise((r) => setTimeout(r, gapMs)); }
    });
    socket.on("data", (chunk) => { reply += chunk; });
    socket.on("error", () => {});
    socket.on("close", () => resolve(reply || "closed"));
  });
}

test("the bridge sends a caption and screenshots as one literal Pi message in every delivery mode", async () => {
  const b = await bridge();
  try {
    assert.equal((await b.request({ kind: "state" }) as SessionInteractionState).imageInput, true);
    await b.request({ kind: "send-images", text: "look here", images: [TINY, SCREENSHOT], delivery: "send" });
    b.setIdle(false);
    await b.request({ kind: "send-images", text: "now this", images: [TINY], delivery: "steer" });
    await b.request({ kind: "send-images", text: "later", images: [TINY], delivery: "followUp" });
    await assert.rejects(b.request({ kind: "send-images", text: "go", images: [TINY], delivery: "send" }), /Steer|Queue/);
    assert.deepEqual(b.sent.map(({ options }) => options), [
      { deliverAs: "steer", expandPromptTemplates: false }, { deliverAs: "steer", expandPromptTemplates: false }, { deliverAs: "followUp", expandPromptTemplates: false },
    ]);
    assert.deepEqual(b.sent[0]!.content, [{ type: "text", text: "look here" }, { type: "image", ...TINY }, { type: "image", ...SCREENSHOT }]);
  } finally { await b.close(); }
});

test("the bridge rechecks the model at dispatch and never sends the caption alone", async () => {
  const b = await bridge();
  try {
    b.setModel(TEXT_ONLY);
    assert.equal((await b.request({ kind: "state" }) as SessionInteractionState).imageInput, undefined);
    await assert.rejects(b.request({ kind: "send-images", text: "look", images: [TINY], delivery: "send" }), new RegExp(IMAGES_UNAVAILABLE.slice(0, 20)));
    b.setModel(undefined);
    await assert.rejects(b.request({ kind: "send-images", text: "look", images: [TINY], delivery: "send" }), /Images unavailable/);
    assert.deepEqual(b.sent, []);
  } finally { await b.close(); }
  const child = await bridge({ subagent: true });
  try {
    assert.equal((await child.request({ kind: "state" }) as SessionInteractionState).imageInput, undefined);
    await assert.rejects(child.request({ kind: "send-images", text: "look", images: [TINY], delivery: "send" }), /Not available for a subagent/);
    // A large image frame to a read-only bridge is closed before it is buffered.
    const frame = JSON.stringify({ kind: "send-images", ...child.server.target, version: 1, id: "x", text: "look", images: [SCREENSHOT], delivery: "send" }) + "\n";
    assert.equal(await raw(interactionSocketPath("managed", child.env), [frame]), "closed");
    assert.deepEqual(child.sent, []);
  } finally { await child.close(); }
});

test("duplicate image request ids replay one dispatch from a fixed-size receipt", async () => {
  const b = await bridge();
  try {
    const body = { kind: "send-images", text: "look", images: [SCREENSHOT], delivery: "send" };
    await Promise.all([b.request(body, "same"), b.request(body, "same")]);
    assert.equal(b.sent.length, 1);
    await assert.rejects(b.request({ ...body, text: "other" }, "same"), /already used/);
    assert.equal(b.sent.length, 1);
  } finally { await b.close(); }
});

test("only image frames pass the ordinary cap, bounded in size and in flight, and partial frames send nothing", async () => {
  const b = await bridge();
  const path = interactionSocketPath("managed", b.env);
  const envelope = { ...b.server.target, version: 1 };
  try {
    // A large frame of another kind closes at the ordinary cap, before it is read whole.
    const text = JSON.stringify({ ...envelope, id: "t", kind: "send-message", text: "x".repeat(INTERACTION_BYTE_CAP), delivery: "send" }) + "\n";
    assert.equal(await raw(path, [text]), "closed");
    const unprefixed = JSON.stringify({ ...envelope, id: "u", kind: "send-images", text: "look", images: [SCREENSHOT], delivery: "send" }) + "\n";
    assert.equal(await raw(path, [unprefixed]), "closed");
    // An image frame past its own cap closes.
    const huge = `{"kind":"send-images","pad":"${"x".repeat(IMAGE_FRAME_CAP)}"}\n`;
    assert.equal(await raw(path, [huge]), "closed");
    // Truncated: the frame never ends, so the connection times out without a send.
    const frame = JSON.stringify({ kind: "send-images", ...envelope, id: "p", text: "look", images: [SCREENSHOT], delivery: "send" });
    const partials = [raw(path, [frame.slice(0, 400_000)]), raw(path, [frame.slice(0, 400_000)])];
    await new Promise((r) => setTimeout(r, 100));
    // Two image frames are held at once; a third is closed rather than buffered.
    assert.equal(await raw(path, [frame.slice(0, 400_000)]), "closed");
    assert.deepEqual(await Promise.all(partials), ["closed", "closed"]);
    // Slots are released, in chunks too.
    const chunks = Array.from({ length: Math.ceil(frame.length / 65_536) }, (_, i) => frame.slice(i * 65_536, (i + 1) * 65_536));
    assert.match(await raw(path, [...chunks, "\n"]), /"accepted":true/);
    assert.equal(b.sent.length, 1);
    // The prefix admits the buffer only: a repeated `kind` naming another request closes past the ordinary cap.
    const smuggled = `{"kind":"send-images","pad":"${"x".repeat(INTERACTION_BYTE_CAP)}",${JSON.stringify({ ...envelope, id: "s", kind: "state" }).slice(1)}\n`;
    assert.equal(await raw(path, [smuggled]), "closed");
    // A bad image inside a well-formed frame closes without a send.
    const bad = JSON.stringify({ kind: "send-images", ...envelope, id: "b", text: "look", images: [{ ...SCREENSHOT, mimeType: "image/gif" }], delivery: "send" }) + "\n";
    assert.equal(await raw(path, [bad]), "closed");
    assert.equal(b.sent.length, 1);
  } finally { await b.close(); }
});

test("an older bridge refuses an image request whole, and the client reports it", async () => {
  const dir = await mkdtemp("/tmp/hc-img.");
  const env = { PI_AGENT_HUB_DIR: dir };
  const path = interactionSocketPath("managed", env);
  await mkdir(dirname(path));
  // The bridge from before images: it reads one 256 KiB frame and refuses an unknown kind by closing.
  const server = createServer((socket) => {
    let size = 0;
    socket.on("data", (chunk) => { size += chunk.length; if (size > INTERACTION_BYTE_CAP) socket.destroy(); });
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  try {
    await assert.rejects(requestSessionInteraction({ version: 1, id: "r", managedId: "managed", piSessionId: "pi", instanceId: "i", kind: "send-images", text: "look", images: [SCREENSHOT], delivery: "send" }, env, 500), /Delivery not confirmed/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

async function webWith(b: Awaited<ReturnType<typeof bridge>>, fn: (post: (path: string, body: unknown, type?: string) => Promise<Response>, calls: string[], deps: WebServerDeps) => Promise<void>, session = managedSession("managed", { status: "waiting", piSessionId: "pi", interaction: { version: 1, instanceId: b.server.target.instanceId } })) {
  const staticDir = await mkdtemp(join(tmpdir(), "pi-hub-img-"));
  await writeFile(join(staticDir, "index.html"), "<title>Hub</title>");
  const calls: string[] = [];
  const restore = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = b.env.PI_AGENT_HUB_DIR;
  const loadState = (target: Parameters<WebServerDeps["loadState"]>[0]) => requestSessionInteraction({ ...target, version: 1, id: crypto.randomUUID(), kind: "state" }) as Promise<SessionInteractionState>;
  const deps: WebServerDeps = {
    staticDir, sessions: () => [session], loadState,
    loadConversation: async () => ({ branchId: "b", revision: "r", items: [] }),
    async submitAnswer() { calls.push("answer"); },
    // The production send, over the real socket.
    async sendMessage(target, text, delivery, images) { calls.push(`send:${delivery}:${images?.length ?? 0}`); await sendSessionMessage(target, text, delivery, images); },
    async acknowledge() {}, async touch(id) { calls.push(`touch:${id}`); }, async open() {},
  };
  const web = createWebServer(deps);
  await new Promise<void>((done) => web.server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, type = IMAGE_REPLY_TYPE) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": type, Origin: base }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try { await fn(post, calls, deps); }
  finally { await web.close(); await rm(staticDir, { recursive: true, force: true }); if (restore === undefined) delete process.env.PI_AGENT_HUB_DIR; else process.env.PI_AGENT_HUB_DIR = restore; }
}

test("the guarded web reply route carries caption and screenshots to Pi through the real bridge", async () => {
  const b = await bridge();
  try {
    await webWith(b, async (post, calls) => {
      const target = { piSessionId: "pi", instanceId: b.server.target.instanceId };
      const reply = { ...target, text: "this screen", images: [SCREENSHOT, TINY], delivery: "send" };
      const response = await post("/api/sessions/managed/reply", reply);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: "accepted" });
      assert.deepEqual(b.sent[0]!.content, [{ type: "text", text: "this screen" }, { type: "image", ...SCREENSHOT }, { type: "image", ...TINY }]);
      // The detail advertises images only while the bridge and model take them.
      const shown = await (await fetch(response.url.replace("/reply", ""))).json() as { interaction: { canSendImages?: boolean } };
      assert.equal(shown.interaction.canSendImages, true);
      b.setModel(TEXT_ONLY);
      const hidden = await (await fetch(response.url.replace("/reply", ""))).json() as { interaction: { canSendImages?: boolean } };
      assert.equal("canSendImages" in hidden.interaction, false);
      const refused = await post("/api/sessions/managed/reply", reply);
      assert.equal(refused.status, 409);
      assert.match((await refused.json() as { error: string }).error, /Images unavailable/);
      b.setModel(VISION);
      // Ordinary text keeps its own path: a string, with commands expanded while idle.
      assert.equal((await post("/api/sessions/managed/reply", { ...target, text: "plain words", delivery: "send" }, "application/json")).status, 200);
      assert.deepEqual(b.sent[1], { content: "plain words", options: { deliverAs: "steer", expandPromptTemplates: true } });
      b.setIdle(false);
      for (const delivery of ["steer", "followUp"]) assert.equal((await post("/api/sessions/managed/reply", { ...reply, delivery })).status, 200);
      assert.deepEqual(b.sent.slice(2).map(({ options }) => (options as { deliverAs: string }).deliverAs), ["steer", "followUp"]);
      assert.deepEqual(calls.filter((call) => call.startsWith("send")), ["send:send:2", "send:send:0", "send:steer:2", "send:followUp:2"]);
    });
  } finally { await b.close(); }
});

test("the web route refuses bad, stale, child, foreign and misrouted image replies without a send", async () => {
  const b = await bridge();
  try {
    await webWith(b, async (post, calls) => {
      const target = { piSessionId: "pi", instanceId: b.server.target.instanceId };
      const reply = { ...target, text: "look", images: [TINY], delivery: "send" };
      const statuses = async (cases: [unknown, number][]) => { for (const [body, status] of cases) assert.equal((await post("/api/sessions/managed/reply", body)).status, status, JSON.stringify(body).slice(0, 80)); };
      await statuses([
        [{ ...reply, text: "/skill:review" }, 400], [{ ...reply, text: " " }, 400], [{ ...reply, images: [] }, 400],
        [{ ...reply, images: [{ ...TINY, mimeType: "image/gif" }] }, 400], [{ ...reply, images: [{ ...TINY, data: TINY.data.slice(0, -4) }] }, 400],
        [{ ...reply, delivery: "shout" }, 400], [{ ...reply, instanceId: "old" }, 409], [{ ...reply, piSessionId: "other" }, 409],
        ["{\"truncated\":", 400],
      ]);
      const slash = await post("/api/sessions/managed/reply", { ...reply, text: "/skill:review" });
      assert.deepEqual(await slash.json(), { error: "Images cannot go with a slash command" });
      // Over the image envelope cap, by declared length and while streaming.
      assert.equal((await post("/api/sessions/managed/reply", JSON.stringify({ ...reply, pad: "x".repeat(IMAGE_FRAME_CAP) }))).status, 413);
      // Images are refused on the ordinary JSON type and on every other route, never dropped to a caption.
      assert.equal((await post("/api/sessions/managed/reply", reply, "application/json")).status, 400);
      assert.equal((await post("/api/sessions/managed/answer", { ...target, toolCallId: "c", answers: [], images: [TINY] }, "application/json")).status, 400);
      // Other routes keep the JSON-only check a server from before images applied to /reply too: a tiny image reply
      // sent there is refused whole, so its caption never goes alone.
      assert.equal((await post("/api/sessions/managed/next", reply)).status, 403);
      // The ordinary 64 KiB body bound holds for JSON.
      assert.equal((await post("/api/sessions/managed/reply", { ...target, text: "x".repeat(70_000), delivery: "send" }, "application/json")).status, 413);
      // Another origin.
      const foreign = await fetch((await post("/api/sessions/managed/reply", reply)).url, { method: "POST", headers: { "Content-Type": IMAGE_REPLY_TYPE, Origin: "https://evil.example.com" }, body: JSON.stringify(reply) });
      assert.equal(foreign.status, 403);
      // The foreign post's URL came from one valid post, the only send.
      assert.equal(b.sent.length, 1);
      assert.deepEqual(calls, ["send:send:1", "touch:managed"]);
    });
    await webWith(b, async (post, calls) => {
      assert.equal((await post("/api/sessions/managed/reply", { piSessionId: "pi", instanceId: b.server.target.instanceId, text: "look", images: [TINY], delivery: "send" })).status, 404);
      assert.deepEqual(calls, []);
    }, managedSession("managed", { kind: "subagent", status: "waiting", piSessionId: "pi", interaction: { version: 1, instanceId: b.server.target.instanceId } }));
  } finally { await b.close(); }
});

test("competing uploads are bounded and an abandoned upload frees its slot", async () => {
  const b = await bridge();
  try {
    await webWith(b, async (post) => {
      const target = { piSessionId: "pi", instanceId: b.server.target.instanceId };
      const url = new URL((await post("/api/sessions/managed/reply", { ...target, text: "warm", images: [TINY], delivery: "send" })).url);
      const hold = () => {
        const req = httpRequest({ host: url.hostname, port: url.port, path: url.pathname, method: "POST", headers: { "Content-Type": IMAGE_REPLY_TYPE, Origin: url.origin, "Content-Length": 1_000_000 } });
        req.on("error", () => {});
        req.write("{\"text\":\"");
        return req;
      };
      const held = [hold(), hold()];
      await new Promise((r) => setTimeout(r, 100));
      const busy = await post("/api/sessions/managed/reply", { ...target, text: "look", images: [TINY], delivery: "send" });
      assert.equal(busy.status, 429);
      for (const req of held) req.destroy();
      await new Promise((r) => setTimeout(r, 100));
      assert.equal((await post("/api/sessions/managed/reply", { ...target, text: "look", images: [TINY], delivery: "send" })).status, 200);
      assert.equal(b.sent.length, 2);
    });
  } finally { await b.close(); }
});
