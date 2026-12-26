import { createConnection } from "node:net";
import { DEFAULT_REQUEST_TIMEOUT_MSEC } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { isErrno } from "../core/atomic-json.js";
import type { PoolRequest, PoolResponse } from "./pool-protocol.js";

export class McpPoolClient {
  /** The same deadline the MCP SDK gives a direct request. */
  constructor(private socketPath: string, private timeoutMs = DEFAULT_REQUEST_TIMEOUT_MSEC) {}

  listTools(serverId: string): Promise<unknown> {
    return this.request({ id: crypto.randomUUID(), type: "listTools", serverId });
  }

  callTool(serverId: string, toolName: string, args: unknown): Promise<unknown> {
    return this.request({ id: crypto.randomUUID(), type: "callTool", serverId, toolName, args });
  }

  private request(request: PoolRequest): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(this.socketPath);
      const fail = (error: Error) => { socket.destroy(); reject(error); };
      const timer = setTimeout(() => fail(new Error(`MCP pool did not answer within ${this.timeoutMs} ms`)), this.timeoutMs);
      socket.on("close", () => {
        clearTimeout(timer);
        reject(new Error("MCP pool closed the connection before it answered")); // No effect once settled.
      });
      let buffer = "";
      socket.setEncoding("utf8");
      socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
      socket.on("data", (chunk) => {
        // Search only the new text: rescanning the whole buffer makes a large result quadratic.
        const end = chunk.indexOf("\n");
        if (end === -1) {
          buffer += chunk;
          return;
        }
        let response: PoolResponse;
        try {
          response = JSON.parse(buffer + chunk.slice(0, end)) as PoolResponse;
        } catch {
          fail(new Error("MCP pool sent an invalid response"));
          return;
        }
        socket.end();
        if (response.ok) resolve(response.result);
        else reject(new Error(response.error));
      });
      socket.on("error", (error) => {
        fail(isErrno(error, "ENOENT") || isErrno(error, "ECONNREFUSED") ? new Error("MCP pool is not running; run `pi-hub mcp-pool`") : error);
      });
    });
  }
}
