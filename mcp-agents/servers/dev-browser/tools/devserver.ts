/**
 * devserver: start, stop and read the output of the configured dev servers.
 */
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import { configs, start, status, stop, tail } from "../devServers.ts";
import { resolveDir } from "../files.ts";
import { result } from "../helpers.ts";

const nameSchema = z.string().min(1).optional().describe('The dev server\'s name from dev_server_list. Default: the only one, or "app"');

async function pick(name: string | undefined): Promise<string> {
  if (name !== undefined) {
    return name;
  }
  const names = Object.keys(configs());
  return names.length === 1 ? names[0] : "app";
}

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const devServerTools: ToolDefinition<any>[] = [
  defineTool({
    name: "dev_server_list",
    title: "Dev servers",
    description: "Lists the dev servers this MCP server may start (configured by the user), with their command, URL and whether they run.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (_args, context) => {
      await resolveDir(context);
      const all = configs();
      const names = Object.keys(all);
      if (names.length === 0) {
        return result("No dev servers are configured. The user can set DEV_SERVERS (JSON) or DEV_SERVER_COMMAND in this MCP server's environment, or create .dev-browser/servers.json.");
      }
      const lines = names.map((name) => {
        const state = status(name);
        const settings = all[name];
        return `- **${name}**: \`${settings.command}\`${settings.cwd ? ` in ${settings.cwd}` : ""}${settings.url ? ` → ${settings.url}` : ""} — ${state.running ? `running (pid ${state.pid})` : state.exitCode !== undefined ? `exited (${state.exitCode})` : "not started here"}`;
      });
      return result(lines.join("\n"), { servers: names.map((name) => ({ name, ...all[name], ...status(name) })) });
    },
  }),
  defineTool({
    name: "dev_server_start",
    title: "Start dev server",
    description: "Starts a configured dev server and waits until it is ready (its URL answers, or it prints its ready message). Returns its first output, which shows build errors.",
    inputSchema: { name: nameSchema },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ name }, context) => {
      await resolveDir(context);
      return result(await start(await pick(name), (message) => context.status(message)));
    },
  }),
  defineTool({
    name: "dev_server_stop",
    title: "Stop dev server",
    description: "Stops a dev server that this MCP server started, with everything it started.",
    inputSchema: { name: nameSchema },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    run: async ({ name }, context) => {
      await resolveDir(context);
      return result(await stop(await pick(name)));
    },
  }),
  defineTool({
    name: "dev_server_restart",
    title: "Restart dev server",
    description: "Stops and starts a dev server, for example after changing its configuration or dependencies.",
    inputSchema: { name: nameSchema },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    run: async ({ name }, context) => {
      await resolveDir(context);
      const chosen = await pick(name);
      const stopped = await stop(chosen);
      return result(`${stopped}\n${await start(chosen, (message) => context.status(message))}`);
    },
  }),
  defineTool({
    name: "dev_server_logs",
    title: "Dev server output",
    description: "Returns the latest output (stdout and stderr) of a dev server this MCP server started: build errors, server-side exceptions, request logs.",
    inputSchema: {
      name: nameSchema,
      lines: z.number().int().min(1).max(2000).optional().describe("Default: 100"),
      grep: z.string().optional().describe("Only lines matching this regular expression, like 'error|warn'"),
      sinceSeconds: z.number().int().min(1).optional().describe("Only the last so many seconds"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ name, lines, grep, sinceSeconds }, context) => {
      await resolveDir(context);
      const chosen = await pick(name);
      const output = tail(chosen, lines ?? 100, grep, sinceSeconds === undefined ? undefined : Date.now() - sinceSeconds * 1000);
      const state = status(chosen);
      return result(
        `${chosen}: ${state.running ? `running (pid ${state.pid})` : state.exitCode !== undefined ? `exited (${state.exitCode})` : "not started by this MCP server"}\n\n\`\`\`\n${output || "(no output)"}\n\`\`\``,
        { name: chosen, ...state, output },
      );
    },
  }),
];
