import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { startMcpPool } from "../src/mcp/pool-daemon.js";
import { McpPoolClient } from "../src/mcp/pool-client.js";
import type { DirectMcpClient } from "../src/mcp/direct-client.js";

function fakeClient(): DirectMcpClient {
  return {
    async listTools() { return [{ name: "echo" }]; },
    async callTool(name) { return { content: [{ type: "text", text: `${name}-ok` }] }; },
    async close() {},
  };
}

test("MCP pool lists and calls pooled stdio server over Unix socket", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-pool-"));
  const catalogPath = join(root, "mcp.json");
  const socketPath = join(root, "pool.sock");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: { fake: { type: "stdio", command: "fake", pool: true } } }), "utf8");
  const pool = await startMcpPool({ socketPath, catalogPath, createClient: async () => fakeClient() });
  try {
    const client = new McpPoolClient(socketPath);
    assert.deepEqual(await client.listTools("fake"), [{ name: "echo" }]);
    assert.deepEqual(await client.callTool("fake", "echo", {}), { content: [{ type: "text", text: "echo-ok" }] });
  } finally {
    await pool.close();
  }
});

test("MCP pool reports unavailable pooled server", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-pool-"));
  const catalogPath = join(root, "mcp.json");
  const socketPath = join(root, "pool.sock");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: {} }), "utf8");
  const pool = await startMcpPool({ socketPath, catalogPath, createClient: async () => fakeClient() });
  try {
    await assert.rejects(new McpPoolClient(socketPath).listTools("missing"), /unavailable/);
  } finally {
    await pool.close();
  }
});

/** A pool socket that answers the first bytes of a request with `answer`. */
async function withPoolSocket(answer: (socket: Socket) => void, run: (client: McpPoolClient) => Promise<void>): Promise<void> {
  const socketPath = join(await mkdtemp(join(tmpdir(), "pi-agent-hub-pool-")), "pool.sock");
  const server = createServer((socket) => socket.once("data", () => answer(socket)));
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  server.unref(); // A call that never settles must fail its test, not hold the run open.
  try {
    await run(new McpPoolClient(socketPath));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("MCP pool client searches a large result once, not again for every chunk", async (t) => {
  const result = "x".repeat(2 * 1024 * 1024);
  await withPoolSocket((socket) => socket.write(`${JSON.stringify({ id: "1", ok: true, result })}\n`), async (client) => {
    let searched = 0;
    const indexOf = String.prototype.indexOf;
    t.mock.method(String.prototype, "indexOf", function (this: string, text: string, from?: number) {
      if (text === "\n") searched += this.length - (from ?? 0);
      return indexOf.call(this, text, from);
    });
    const received = await client.callTool("fake", "echo", {});
    t.mock.restoreAll();
    assert.ok(received === result);
    assert.ok(searched > 0 && searched < 2 * result.length, `searched ${searched} characters of ${result.length}`);
  });
});

test("MCP pool client joins a result split inside a character and before its newline", async () => {
  const line = Buffer.from(JSON.stringify({ id: "1", ok: true, result: "a\nb é 🙂" }));
  await withPoolSocket(async (socket) => {
    for (const byte of line) {
      socket.write(Buffer.of(byte));
      await new Promise(setImmediate);
    }
    socket.write("\n");
  }, async (client) => assert.equal(await client.callTool("fake", "echo", {}), "a\nb é 🙂"));
});

test("MCP pool client fails a call whose connection drops before the whole result", { timeout: 5000 }, async () => {
  await withPoolSocket((socket) => socket.write('{"id":"1","ok":true,"result":"par', () => socket.destroy()), async (client) => {
    await assert.rejects(client.callTool("fake", "echo", {}), /closed the connection before it answered/);
  });
});
