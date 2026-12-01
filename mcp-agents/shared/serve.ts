/**
 * Starts one agent as an MCP server, over stdio (the default) or Streamable HTTP.
 *
 *   node servers/wikipedia/index.ts                stdio, for VS Code and other local clients
 *   node servers/wikipedia/index.ts --http         HTTP on 127.0.0.1:<port>/mcp
 *
 * Settings (environment variables):
 *   MCP_TRANSPORT        stdio (default) or http; --stdio / --http override it
 *   MCP_HOST             default 127.0.0.1 (0.0.0.0 in the Docker images)
 *   MCP_PORT             default: the server's own port
 *   MCP_AUTH_TOKEN       if set, HTTP requests need "Authorization: Bearer <token>"
 *   MCP_ALLOWED_ORIGINS  browser origins that may call over HTTP, separated by commas. Requests without an Origin
 *                        header, like those of VS Code, are always accepted; localhost origins are by default.
 */
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { CallToolResult, ServerNotification, ServerRequest, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { errorResult, toToolResult, type AgentResult } from "./format.ts";
import { describe } from "./llm.ts";
import { ToolContext, type Notify } from "./progress.ts";

// stdout is the MCP connection in stdio mode, so anything else that would be printed goes to stderr.
console.log = console.error;
console.info = console.error;

const MAX_BODY_BYTES = 4_000_000;
const MCP_PATH = "/mcp";

export type ToolDefinition<Shape extends z.ZodRawShape> = {
  name: string;
  title: string;
  description: string;
  inputSchema: Shape;
  annotations?: ToolAnnotations;
  /** The question the call is about, whose words don't count as evidence for an answer. Tools without one omit it. */
  questionOf?: (args: z.infer<z.ZodObject<Shape>>) => string;
  run: (args: z.infer<z.ZodObject<Shape>>, context: ToolContext) => Promise<AgentResult>;
};

export type ServerDefinition = {
  /** Like research-wikipedia */
  name: string;
  version?: string;
  /** Shown to the client's model, about when to use this server. */
  instructions: string;
  defaultPort: number;
  // Each tool has its own input shape.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: ToolDefinition<any>[];
  /** Settings that are missing or wrong, to log at start. */
  checkSettings?: () => string[];
};

/** Lets a tool definition keep the types of its own arguments. */
export function defineTool<Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): ToolDefinition<Shape> {
  return tool;
}

const ROOTS_TIMEOUT_MS = 3000;

/**
 * @returns The folders the client works in (like the VS Code workspace), or none if it doesn't say
 */
async function listClientRoots(server: McpServer): Promise<string[]> {
  if (server.server.getClientCapabilities()?.roots === undefined) {
    return [];
  }
  try {
    const { roots } = await server.server.listRoots(undefined, { timeout: ROOTS_TIMEOUT_MS });
    return roots.map((root) => root.uri).filter((uri) => uri.startsWith("file://")).map((uri) => fileURLToPath(uri));
  } catch {
    // Over stateless HTTP the server can't ask the client anything.
    return [];
  }
}

function createMcpServer(definition: ServerDefinition): McpServer {
  const server = new McpServer(
    { name: definition.name, version: definition.version ?? "0.1.0" },
    { capabilities: { logging: {} }, instructions: definition.instructions },
  );

  definition.tools.forEach((tool) => {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: true, openWorldHint: true, ...tool.annotations },
      },
      // The SDK checks the arguments against the input schema before this is called.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (args: any, extra: RequestHandlerExtra<ServerRequest, ServerNotification>): Promise<CallToolResult> => {
        const context = new ToolContext({
          logger: definition.name,
          question: tool.questionOf?.(args) ?? "",
          notify: extra.sendNotification as Notify,
          listRoots: () => listClientRoots(server),
          progressToken: extra._meta?.progressToken,
          signal: extra.signal,
        });
        try {
          return toToolResult(await tool.run(args, context), context);
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          context.log("error", `${tool.name} failed: ${text}`);
          return errorResult(`The ${tool.title} could not complete: ${text}`);
        }
      },
    );
  });
  return server;
}

function argument(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

/**
 * Starts the server, over the transport that was asked for.
 */
export async function serve(definition: ServerDefinition): Promise<void> {
  const transport = argument("http") ? "http" : argument("stdio") ? "stdio" : (process.env.MCP_TRANSPORT ?? "stdio").trim().toLowerCase();

  console.error(`${definition.name}: ${describe()}`);
  definition.checkSettings?.().forEach((problem) => console.error(`${definition.name}: ${problem}`));

  if (transport === "http") {
    serveHttp(definition);
  } else {
    await createMcpServer(definition).connect(new StdioServerTransport());
    console.error(`${definition.name}: ready on stdio`);
  }
}

function serveHttp(definition: ServerDefinition): void {
  const host = (process.env.MCP_HOST ?? "127.0.0.1").trim();
  const port = Number(process.env.MCP_PORT ?? definition.defaultPort);
  const token = (process.env.MCP_AUTH_TOKEN ?? "").trim();
  const allowedOrigins = (process.env.MCP_ALLOWED_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter((origin) => origin !== "");

  const isAllowedOrigin = (origin: string | undefined): boolean => {
    if (origin === undefined) {
      return true;
    }
    if (allowedOrigins.length > 0) {
      return allowedOrigins.includes(origin);
    }
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  };

  const hasToken = (request: IncomingMessage): boolean => {
    if (token === "") {
      return true;
    }
    const given = Buffer.from((request.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const sendJson = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(JSON.stringify(body));
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/health") {
      sendJson(response, 200, { status: "ok", server: definition.name });
      return;
    }
    if (url.pathname !== MCP_PATH) {
      sendJson(response, 404, { error: `Not found. The MCP endpoint is ${MCP_PATH}` });
      return;
    }
    if (!isAllowedOrigin(request.headers.origin)) {
      sendJson(response, 403, { error: "This origin may not call this server" });
      return;
    }
    if (!hasToken(request)) {
      sendJson(response, 401, { error: "A valid bearer token is needed" }, { "WWW-Authenticate": "Bearer" });
      return;
    }
    // Stateless: every request gets its own server, so there are no sessions to resume or stream.
    if (request.method !== "POST") {
      sendJson(response, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }, { Allow: "POST" });
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(request));
    } catch (error) {
      sendJson(response, 400, { jsonrpc: "2.0", error: { code: -32700, message: `Parse error: ${error instanceof Error ? error.message : error}` }, id: null });
      return;
    }

    const mcpServer = createMcpServer(definition);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      console.error(`${definition.name}: request failed`, error);
      if (!response.headersSent) {
        sendJson(response, 500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE" ? `${definition.name}: port ${port} is already in use. Set MCP_PORT.` : error);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.error(`${definition.name}: ready on http://${host}:${port}${MCP_PATH}${token === "" ? "" : " (bearer token required)"}`);
    if (token === "" && host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
      console.error(`${definition.name}: listening on ${host} without MCP_AUTH_TOKEN, so anyone who can reach it can use it.`);
    }
  });

  const stop = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("The request is too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
