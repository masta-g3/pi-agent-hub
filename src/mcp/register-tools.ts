import { sessionsStateDir } from "../core/paths.js";
import { mcpResultToText, normalizeMcpInputSchema } from "./adapter.js";
import { loadMcpCatalog, loadProjectMcpState } from "./config.js";
import type { createDirectMcpClient, DirectMcpClient } from "./direct-client.js";
import type { McpPoolClient } from "./pool-client.js";
import { toPiToolName } from "./tool-names.js";

export interface PiToolApi {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    execute(_toolCallId: string, params: unknown, signal?: AbortSignal): Promise<{ content: Array<{ type: "text"; text: string }>; details: unknown }>;
  }): void;
}

export interface RegisterMcpToolsOptions {
  catalogPath?: string;
  poolSocketPath?: string;
  createClient?: typeof createDirectMcpClient;
  createPoolClient?: (socketPath: string) => Pick<McpPoolClient, "listTools" | "callTool">;
  /** Shutdown: stops servers still connecting and registers nothing more. */
  signal?: AbortSignal;
  /** Called once with the servers that failed to start. */
  notify?: (message: string) => void;
}

export async function registerMcpTools(pi: PiToolApi, cwd: string, options: RegisterMcpToolsOptions = {}): Promise<() => Promise<void>> {
  const catalog = await loadMcpCatalog(options.catalogPath);
  const project = await loadProjectMcpState(cwd);
  const clients: DirectMcpClient[] = [];
  const usedNames = new Set<string>();
  const failures: string[] = [];
  const signal = options.signal;

  // Each server starts on its own: one that fails or hangs past the SDK's deadline never blocks or leaks the others.
  for (const serverId of project.enabledServers) {
    let client: DirectMcpClient | undefined;
    let tools: Awaited<ReturnType<DirectMcpClient["listTools"]>>;
    try {
      signal?.throwIfAborted();
      const server = catalog.servers[serverId];
      if (!server) throw new Error("enabled but missing from catalog");
      if (server.type === "stdio" && server.pool) {
        const { McpPoolClient } = await import("./pool-client.js");
        signal?.throwIfAborted();
        const socketPath = options.poolSocketPath ?? `${sessionsStateDir()}/pool/pool.sock`;
        client = pooledClient(serverId, options.createPoolClient?.(socketPath) ?? new McpPoolClient(socketPath));
      } else {
        const createClient = options.createClient ?? (await import("./direct-client.js")).createDirectMcpClient;
        signal?.throwIfAborted();
        client = await createClient(serverId, server, { signal });
      }
      tools = await client.listTools({ signal });
      signal?.throwIfAborted();
    } catch (error) {
      // A close failure must not stop the remaining servers or leak the ones already connected.
      await client?.close().catch(() => undefined);
      if (!signal?.aborted) failures.push(`${serverId} (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    clients.push(client);
    for (const tool of tools) {
      const name = toPiToolName(serverId, tool.name, usedNames);
      usedNames.add(name);
      pi.registerTool({
        name,
        label: `${serverId}:${tool.name}`,
        description: tool.description ?? `Call MCP tool ${tool.name} on ${serverId}`,
        parameters: normalizeMcpInputSchema(tool.inputSchema),
        async execute(_toolCallId, params) {
          const result = await client.callTool(tool.name, params);
          return { content: [{ type: "text", text: mcpResultToText(result as Parameters<typeof mcpResultToText>[0]) }], details: result };
        },
      });
    }
  }
  if (failures.length) options.notify?.(`MCP servers failed to start: ${failures.join(", ")}`);

  return async () => {
    await Promise.all(clients.map((client) => client.close()));
  };
}

function pooledClient(serverId: string, client: Pick<McpPoolClient, "listTools" | "callTool">): DirectMcpClient {
  return {
    async listTools() {
      const result = await client.listTools(serverId);
      if (!Array.isArray(result)) throw new Error(`Pooled MCP server ${serverId} returned invalid tools list`);
      return result as Awaited<ReturnType<DirectMcpClient["listTools"]>>;
    },
    async callTool(name, args) {
      return client.callTool(serverId, name, args);
    },
    async close() {},
  };
}
