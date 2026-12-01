/**
 * network: the requests the pages made, their bodies, slow or offline networks, and fake answers.
 */
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import type { RequestEntry } from "../browser.ts";
import { cap, current, result } from "../helpers.ts";

const MAX_BODY = 20_000;

const PROFILES = {
  off: undefined,
  offline: { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  slow3g: { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 },
  fast3g: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
};

function line(entry: RequestEntry): string {
  const outcome = entry.failure ?? (entry.status === undefined ? "pending" : `${entry.status}${entry.statusText ? ` ${entry.statusText}` : ""}`);
  const marks = [entry.mocked ? "mocked" : "", entry.durationMs === undefined ? "" : `${entry.durationMs} ms`].filter((mark) => mark !== "").join(", ");
  return `- [${entry.id}] ${entry.method} ${entry.url.slice(0, 300)} → ${outcome} (${entry.resourceType}${marks ? `, ${marks}` : ""})`;
}

/** Turns a URL pattern with * wildcards into a regular expression, or uses a /regex/ as it is. */
function patternToRegex(pattern: string): RegExp {
  const regex = /^\/(.+)\/([a-z]*)$/.exec(pattern);
  if (regex !== null) {
    return new RegExp(regex[1], regex[2]);
  }
  return new RegExp(pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"));
}

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const networkTools: ToolDefinition<any>[] = [
  defineTool({
    name: "network_requests",
    title: "Network requests",
    description: "Lists the requests the pages made, newest last: method, URL, status or failure, type and duration. Requests to hosts that are not allowed show as blocked.",
    inputSchema: {
      filter: z.string().optional().describe("Only URLs containing this text"),
      failedOnly: z.boolean().optional().describe("Only failed or blocked requests and HTTP status 400 and up"),
      type: z.enum(["all", "api", "document", "script", "stylesheet", "image", "font", "other"]).optional().describe("api = fetch and XHR. Default: all"),
      limit: z.number().int().min(1).max(500).optional().describe("Default: 50"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ filter, failedOnly, type, limit }, context) => {
      const { session } = await current(context);
      let entries = session.requests;
      if (filter) {
        entries = entries.filter((entry) => entry.url.includes(filter));
      }
      if (failedOnly) {
        entries = entries.filter((entry) => entry.failure !== undefined || (entry.status ?? 0) >= 400);
      }
      if (type === "api") {
        entries = entries.filter((entry) => entry.resourceType === "fetch" || entry.resourceType === "xhr");
      } else if (type === "other") {
        entries = entries.filter((entry) => !["fetch", "xhr", "document", "script", "stylesheet", "image", "font"].includes(entry.resourceType));
      } else if (type !== undefined && type !== "all") {
        entries = entries.filter((entry) => entry.resourceType === type);
      }
      const shown = entries.slice(-(limit ?? 50));
      return result(
        shown.length === 0 ? "No matching requests." : `${entries.length > shown.length ? `Last ${shown.length} of ${entries.length}:\n` : ""}${shown.map(line).join("\n")}\n\nUse network_request with an id for headers and bodies.`,
        { requests: shown.map(({ id, method, url, status, failure, resourceType, durationMs, mocked }) => ({ id, method, url, status, failure, resourceType, durationMs, mocked })) },
      );
    },
  }),
  defineTool({
    name: "network_request",
    title: "Request details",
    description: "Returns one request with its headers, request body and response body (cut off at 20 kB).",
    inputSchema: { id: z.number().int().describe("The id from network_requests") },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ id }, context) => {
      const { session } = await current(context);
      const entry = session.requests.find((candidate) => candidate.id === id);
      if (entry === undefined) {
        return result(`There is no request ${id} (any more). Only the last 1000 are kept.`);
      }
      const requestHeaders = await entry.request.allHeaders().catch(() => entry.request.headers());
      const postData = entry.request.postData();
      let responseHeaders: Record<string, string> = {};
      let body = "";
      if (entry.response !== undefined) {
        responseHeaders = await entry.response.allHeaders().catch(() => entry.response!.headers());
        const type = responseHeaders["content-type"] ?? "";
        if (/json|text|javascript|xml|html|css|graphql|x-www-form/i.test(type)) {
          body = await entry.response.text().then((text) => cap(text, MAX_BODY)).catch((error) => `(body not available: ${error instanceof Error ? error.message : error})`);
        } else {
          body = type === "" ? "(no content type)" : `(${type}: not shown)`;
        }
      }
      const headers = (all: Record<string, string>) => Object.entries(all).map(([name, value]) => `${name}: ${/^(cookie|authorization|set-cookie)$/i.test(name) ? "(hidden)" : value}`).join("\n");
      return result(
        [
          line(entry),
          `### Request headers\n\`\`\`\n${headers(requestHeaders)}\n\`\`\``,
          postData ? `### Request body\n\`\`\`\n${cap(postData, MAX_BODY)}\n\`\`\`` : "",
          entry.response ? `### Response headers\n\`\`\`\n${headers(responseHeaders)}\n\`\`\`` : "",
          entry.response ? `### Response body\n\`\`\`\n${body}\n\`\`\`` : "",
        ].filter((part) => part !== "").join("\n\n"),
        { id, method: entry.method, url: entry.url, status: entry.status, failure: entry.failure, postData, body },
      );
    },
  }),
  defineTool({
    name: "network_throttle",
    title: "Throttle network",
    description: "Makes the network slow (slow3g, fast3g) or offline for all tabs, to test loading states and error handling. off restores it.",
    inputSchema: { profile: z.enum(["off", "slow3g", "fast3g", "offline"]) },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ profile }, context) => {
      const { session } = await current(context);
      await session.setThrottle(PROFILES[profile as keyof typeof PROFILES]);
      return result(profile === "off" ? "The network is back to normal." : `The network is now ${profile}.`);
    },
  }),
  defineTool({
    name: "network_mock",
    title: "Fake a response",
    description: "Answers requests whose URL matches a pattern with a fixed response, to test error states or missing backends. Patterns use * as a wildcard (like */api/users*) or /regex/.",
    inputSchema: {
      urlPattern: z.string().min(1),
      status: z.number().int().min(100).max(599).optional().describe("Default: 200"),
      body: z.string().optional().describe("Default: empty"),
      contentType: z.string().optional().describe("Default: application/json"),
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ urlPattern, status, body, contentType }, context) => {
      const { session } = await current(context);
      session.mocks = session.mocks.filter((mock) => mock.pattern !== urlPattern);
      session.mocks.push({ pattern: urlPattern, regex: patternToRegex(urlPattern), status: status ?? 200, body: body ?? "", contentType: contentType ?? "application/json" });
      return result(`Requests matching ${urlPattern} now get ${status ?? 200}. Active fakes: ${session.mocks.map((mock) => mock.pattern).join(", ")}. Reload the page to see the effect.`);
    },
  }),
  defineTool({
    name: "network_mock_clear",
    title: "Stop faking responses",
    description: "Removes one fake response (by its pattern) or all of them.",
    inputSchema: { urlPattern: z.string().optional().describe("Default: all") },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ urlPattern }, context) => {
      const { session } = await current(context);
      session.mocks = urlPattern === undefined ? [] : session.mocks.filter((mock) => mock.pattern !== urlPattern);
      return result(session.mocks.length === 0 ? "No fake responses are active." : `Still active: ${session.mocks.map((mock) => mock.pattern).join(", ")}`);
    },
  }),
];
