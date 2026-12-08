import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { projectMcpStatePath } from "../src/core/paths.js";
import { registerMcpTools, type PiToolApi } from "../src/mcp/register-tools.js";
import type { DirectMcpClient } from "../src/mcp/direct-client.js";
import { McpPoolClient } from "../src/mcp/pool-client.js";

const here = dirname(fileURLToPath(import.meta.url));

function fakeClient(): DirectMcpClient {
  return {
    async listTools() {
      return [{ name: "echo", description: "Echo", inputSchema: { type: "object", properties: {} } }];
    },
    async callTool() {
      return { content: [{ type: "text", text: "ok" }] };
    },
    async close() {},
  };
}

test("registerMcpTools registers enabled project tools and cleanup closes clients", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-register-"));
  const project = join(root, "project");
  const catalogPath = join(root, "mcp.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: { fake: { type: "stdio", command: "fake" } } }), "utf8");
  await mkdir(dirname(projectMcpStatePath(project)), { recursive: true });
  await writeFile(projectMcpStatePath(project), JSON.stringify({ version: 1, enabledServers: ["fake"] }), "utf8");

  const tools: Parameters<PiToolApi["registerTool"]>[0][] = [];
  let closed = false;
  const cleanup = await registerMcpTools({ registerTool: (tool) => tools.push(tool) }, project, {
    catalogPath,
    createClient: async () => ({ ...fakeClient(), close: async () => { closed = true; } }),
  });

  assert.equal(tools[0]?.name, "mcp_fake_echo");
  assert.deepEqual(await tools[0]?.execute("id", {}, undefined), {
    content: [{ type: "text", text: "ok" }],
    details: { content: [{ type: "text", text: "ok" }] },
  });
  await cleanup();
  assert.equal(closed, true);
});

test("registerMcpTools resolves project MCP state through workspace .pi symlink", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-register-"));
  const primary = join(root, "api");
  const workspace = join(root, "workspace");
  const catalogPath = join(root, "mcp.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: { fake: { type: "stdio", command: "fake" } } }), "utf8");
  await mkdir(dirname(projectMcpStatePath(primary)), { recursive: true });
  await writeFile(projectMcpStatePath(primary), JSON.stringify({ version: 1, enabledServers: ["fake"] }), "utf8");
  await mkdir(workspace, { recursive: true });
  await symlink(join(primary, ".pi"), join(workspace, ".pi"), "dir");

  const tools: Parameters<PiToolApi["registerTool"]>[0][] = [];
  await registerMcpTools({ registerTool: (tool) => tools.push(tool) }, workspace, {
    catalogPath,
    createClient: async () => fakeClient(),
  });

  assert.equal(tools[0]?.name, "mcp_fake_echo");
});

test("registerMcpTools errors clearly when enabled server is missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-register-"));
  const project = join(root, "project");
  const catalogPath = join(root, "mcp.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: {} }), "utf8");
  await mkdir(dirname(projectMcpStatePath(project)), { recursive: true });
  await writeFile(projectMcpStatePath(project), JSON.stringify({ version: 1, enabledServers: ["missing"] }), "utf8");

  const notices: string[] = [];
  await registerMcpTools({ registerTool: () => {} }, project, { catalogPath, createClient: async () => fakeClient(), notify: (message) => notices.push(message) });
  assert.deepEqual(notices, ["MCP servers failed to start: missing (enabled but missing from catalog)"]);
});

test("registerMcpTools registers pooled tools through pool client", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-register-"));
  const project = join(root, "project");
  const catalogPath = join(root, "mcp.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: { fake: { type: "stdio", command: "fake", pool: true } } }), "utf8");
  await mkdir(dirname(projectMcpStatePath(project)), { recursive: true });
  await writeFile(projectMcpStatePath(project), JSON.stringify({ version: 1, enabledServers: ["fake"] }), "utf8");

  const tools: Parameters<PiToolApi["registerTool"]>[0][] = [];
  await registerMcpTools({ registerTool: (tool) => tools.push(tool) }, project, {
    catalogPath,
    createPoolClient: () => ({
      async listTools() { return [{ name: "echo", inputSchema: { type: "object", properties: {} } }]; },
      async callTool() { return { content: [{ type: "text", text: "pooled-ok" }] }; },
    }),
  });

  assert.equal(tools[0]?.name, "mcp_fake_echo");
  assert.equal((await tools[0]?.execute("id", {}, undefined))?.content[0]?.text, "pooled-ok");
});

async function project(servers: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-register-"));
  const cwd = join(root, "project");
  const catalogPath = join(root, "mcp.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers }), "utf8");
  await mkdir(dirname(projectMcpStatePath(cwd)), { recursive: true });
  await writeFile(projectMcpStatePath(cwd), JSON.stringify({ version: 1, enabledServers: Object.keys(servers) }), "utf8");
  return { root, cwd, catalogPath };
}

test("one failing server does not block the others: its tools are skipped, one notice names it, and cleanup closes the rest", async () => {
  const { cwd, catalogPath } = await project({ a: { type: "stdio", command: "a" }, b: { type: "stdio", command: "b" }, c: { type: "stdio", command: "c" } });
  const tools: string[] = [];
  const notices: string[] = [];
  const closed: string[] = [];
  const cleanup = await registerMcpTools({ registerTool: (tool) => tools.push(tool.name) }, cwd, {
    catalogPath,
    notify: (message) => notices.push(message),
    createClient: async (serverId) => {
      if (serverId === "b") throw new Error("spawn b ENOENT");
      return { ...fakeClient(), close: async () => { closed.push(serverId); } };
    },
  });
  assert.deepEqual(tools, ["mcp_a_echo", "mcp_c_echo"]);
  assert.deepEqual(notices, ["MCP servers failed to start: b (spawn b ENOENT)"]);
  await cleanup();
  assert.deepEqual(closed.sort(), ["a", "c"]);
});

test("a server that never lists its tools registers nothing and leaves no process after shutdown", async () => {
  const { root, cwd, catalogPath } = await project({ hang: {} });
  const pidFile = join(root, "pid");
  await writeFile(catalogPath, JSON.stringify({ version: 1, servers: { hang: { type: "stdio", command: process.execPath, args: [join(here, "fake-mcp-hang-server.js")], env: { FAKE_MCP_PID_FILE: pidFile } } } }), "utf8");
  const tools: string[] = [];
  const notices: string[] = [];
  const shutdown = new AbortController();
  const registering = registerMcpTools({ registerTool: (tool) => tools.push(tool.name) }, cwd, { catalogPath, signal: shutdown.signal, notify: (message) => notices.push(message) });
  const pid = Number((await until(async () => { const text = await readFile(pidFile, "utf8").catch(() => ""); return text.endsWith("listing") ? text : ""; })).split("\n")[0]);
  shutdown.abort();
  await (await registering)();
  assert.deepEqual(tools, []);
  assert.deepEqual(notices, [], "shutdown is not a server failure");
  await until(async () => { try { process.kill(pid, 0); return ""; } catch { return "gone"; } });
});

test("a missing MCP pool tells the user to run pi-hub mcp-pool", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-pool-missing-"));
  await assert.rejects(new McpPoolClient(join(root, "pool.sock")).listTools("fake"), /run `pi-hub mcp-pool`/);
});

test("malformed or missing pool replies reject the request instead of throwing", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-mcp-pool-bad-"));
  const socketPath = join(root, "pool.sock");
  let reply = "not json\n";
  const server = createServer((socket) => { socket.on("data", () => { if (reply) socket.write(reply); }); });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  try {
    await assert.rejects(new McpPoolClient(socketPath).listTools("fake"), /invalid response/);
    reply = "";
    await assert.rejects(new McpPoolClient(socketPath, 50).listTools("fake"), /did not answer within 50 ms/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function until(check: () => Promise<string>): Promise<string> {
  for (let i = 0; i < 200; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail("timed out");
}
