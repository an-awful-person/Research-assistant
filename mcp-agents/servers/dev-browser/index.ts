#!/usr/bin/env node
/**
 * MCP server: a browser for debugging the web apps you develop on this computer. It reads pages, their console and
 * network, takes screenshots, starts your dev server and reads its output, inspects the DOM and CSS, compares how
 * pages look, and audits accessibility and performance. It has no language model of its own.
 *
 * DEV_BROWSER_TOOLS picks the groups of tools, separated by commas (default: core):
 *   core       open, read (snapshot), screenshot, console, click, type, select, press, hover, wait, reload, tabs
 *   devserver  start, stop, restart and read the output of configured dev servers
 *   network    requests and their bodies, throttling, fake responses
 *   dom        find elements, computed styles and CSS rules, run JavaScript, cookies and storage
 *   visual     screen sizes and dark mode, visual baselines and comparisons
 *   audit      accessibility (axe-core), performance metrics, Lighthouse
 *   all        everything
 */
import { serve, type ToolDefinition } from "../../shared/serve.ts";
import { closeBrowser } from "./browser.ts";
import { stopAll } from "./devServers.ts";
import { auditTools } from "./tools/audit.ts";
import { coreTools } from "./tools/core.ts";
import { devServerTools } from "./tools/devserver.ts";
import { domTools } from "./tools/dom.ts";
import { networkTools } from "./tools/network.ts";
import { visualTools } from "./tools/visual.ts";

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const GROUPS: Record<string, ToolDefinition<any>[]> = {
  core: coreTools,
  devserver: devServerTools,
  network: networkTools,
  dom: domTools,
  visual: visualTools,
  audit: auditTools,
};

function chosenGroups(): { groups: string[]; unknown: string[] } {
  const asked = (process.env.DEV_BROWSER_TOOLS ?? "core").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
  if (asked.includes("all")) {
    return { groups: Object.keys(GROUPS), unknown: [] };
  }
  return {
    groups: asked.filter((name) => name in GROUPS),
    unknown: asked.filter((name) => !(name in GROUPS)),
  };
}

const { groups, unknown } = chosenGroups();
const tools = groups.flatMap((name) => GROUPS[name]);

// The browser and the dev servers this server started go when it goes, also when the client just closes the connection.
let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  stopAll();
  await closeBrowser().catch(() => undefined);
  process.exit(0);
}
process.on("exit", stopAll);
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
// Over stdio, the client closing the connection is the signal to stop. Over HTTP, stdin means nothing.
const overHttp = process.argv.includes("--http") || (!process.argv.includes("--stdio") && (process.env.MCP_TRANSPORT ?? "").trim().toLowerCase() === "http");
if (!overHttp) {
  process.stdin.on("close", () => void shutdown());
}

await serve({
  name: "dev-browser",
  instructions:
    "A browser for debugging the web app the user is developing on this computer (localhost). " +
    "Typical flow: dev_server_start (if configured) → browser_open → browser_console / browser_snapshot / browser_screenshot → change the code → browser_reload → check again. " +
    "browser_snapshot is the cheapest way to read a page and gives element refs (like e12) for clicking and typing. Use browser_screenshot to see layout and styling. " +
    "When something fails, check browser_console, network_requests (failedOnly) and dev_server_logs: stack traces are mapped to the project's source files.",
  defaultPort: 3111,
  checkSettings: () => [
    ...(unknown.length ? [`Unknown groups in DEV_BROWSER_TOOLS: ${unknown.join(", ")}. Known: ${Object.keys(GROUPS).join(", ")}, all.`] : []),
    `tool groups: ${groups.join(", ")} (${tools.length} tools)`,
  ],
  tools,
});
