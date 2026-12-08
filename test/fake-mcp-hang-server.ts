// Answers MCP initialize and never answers anything else, like a server stuck listing its tools.
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

if (process.env.FAKE_MCP_PID_FILE) writeFileSync(process.env.FAKE_MCP_PID_FILE, String(process.pid));
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line) as { id?: number; method?: string; params?: { protocolVersion?: string } };
  // The pid file's second line tells the test that tools/list is now pending.
  if (message.method === "tools/list" && process.env.FAKE_MCP_PID_FILE) writeFileSync(process.env.FAKE_MCP_PID_FILE, `${process.pid}\nlisting`);
  if (message.method !== "initialize") return;
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "hang", version: "1.0.0" } } })}\n`);
});
