import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { MANAGED_SESSION_PREFIX } from "../core/names.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { McpServerConfig } from "./config.js";

export interface DirectMcpClient {
  listTools(options?: { signal?: AbortSignal }): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>>;
  callTool(name: string, args: unknown): Promise<unknown>;
  close(): Promise<void>;
}

/** Connects within the SDK's request deadline; a failed or aborted start closes the transport so no server process is left. */
export async function createDirectMcpClient(serverId: string, config: McpServerConfig, options: { signal?: AbortSignal } = {}): Promise<DirectMcpClient> {
  const transport = createTransport(config);
  const client = new Client({ name: `${MANAGED_SESSION_PREFIX}${serverId}`, version: "0.1.0" });
  try {
    await client.connect(transport, { signal: options.signal });
  } catch (error) {
    await transport.close();
    throw error;
  }
  return {
    async listTools(listOptions) {
      const result = await client.listTools(undefined, { signal: listOptions?.signal });
      return result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }));
    },
    async callTool(name: string, args: unknown) {
      return client.callTool({ name, arguments: isRecord(args) ? args : {} });
    },
    async close() {
      await client.close();
    },
  };
}

function createTransport(config: McpServerConfig): Transport {
  if (config.type === "stdio") {
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.env,
      stderr: "pipe",
    });
  }
  return new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: { headers: config.headers },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
