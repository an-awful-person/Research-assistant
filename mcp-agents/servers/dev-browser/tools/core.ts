/**
 * core: open pages, read them, look at them, see their console, and use them.
 */
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import { isAllowedUrl, refusal } from "../allow.ts";
import { cap, current, describeConsole, isProblem, locate, pageLine, result, screenshot, targetSchema } from "../helpers.ts";

const ACTING = { readOnlyHint: false, openWorldHint: false, destructiveHint: false };
const READING = { readOnlyHint: true, openWorldHint: false };
const MAX_SNAPSHOT = 40_000;
/** How long to wait after loading for the requests a page makes right away, like its first API calls. */
const SETTLE_MS = 2000;

async function settle(page: import("playwright-core").Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => undefined);
}

/** What went wrong on the page since a moment, to add to the result of an action. */
async function problemsSince(session: Awaited<ReturnType<typeof current>>["session"], since: number): Promise<string> {
  const problems = session.console.filter((entry) => entry.time >= since && isProblem(entry));
  const failed = session.requests.filter((entry) => entry.time >= since && (entry.failure !== undefined || (entry.status ?? 0) >= 400));
  const parts: string[] = [];
  if (problems.length > 0) {
    parts.push(`### Console problems\n${await describeConsole(problems.slice(-15))}`);
  }
  if (failed.length > 0) {
    parts.push(`### Failed requests\n${failed.slice(-15).map((entry) => `- ${entry.method} ${entry.url} → ${entry.failure ?? `${entry.status} ${entry.statusText ?? ""}`}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const coreTools: ToolDefinition<any>[] = [
  defineTool({
    name: "browser_open",
    title: "Open a page",
    description:
      "Opens a page of a local web app (localhost by default) in the dev browser, in the current tab. Returns its title, the HTTP status, and console errors and failed requests from loading it. Use browser_snapshot to read it and browser_screenshot to see it.",
    inputSchema: {
      url: z.string().min(1).describe("Like http://localhost:5173/settings"),
      waitUntil: z.enum(["load", "domcontentloaded", "networkidle", "commit"]).optional().describe("When the page counts as loaded. Default: load"),
    },
    annotations: ACTING,
    run: async ({ url, waitUntil }, context) => {
      const address = /^[a-z]+:/i.test(url) ? url : `http://${url}`;
      if (!isAllowedUrl(address)) {
        return result(refusal(address), { refused: address });
      }
      const { session, page } = await current(context);
      const since = Date.now();
      context.status(`Open ${address}`);
      const response = await page.goto(address, { waitUntil: waitUntil ?? "load" });
      await settle(page);
      const status = response === null ? "no response" : `${response.status()} ${response.statusText()}`;
      const problems = await problemsSince(session, since);
      return result(
        [`${await pageLine(page)}`, `Status: ${status}`, problems || "No console errors or failed requests while loading."].join("\n\n"),
        { url: page.url(), title: await page.title(), status: response?.status() ?? null },
      );
    },
  }),
  defineTool({
    name: "browser_snapshot",
    title: "Read the page",
    description:
      "Returns the current page as an accessibility tree: headings, text, links, buttons, inputs and their states, each with a ref like [ref=e12] that browser_click, browser_type and other tools accept. Cheaper and more exact than a screenshot for reading text and finding elements.",
    inputSchema: {
      target: targetSchema.optional().describe("Only this part of the page (a ref or selector). Default: the whole page"),
    },
    annotations: READING,
    run: async ({ target }, context) => {
      const { page } = await current(context);
      const snapshot = target === undefined
        ? await page.ariaSnapshot({ mode: "ai" })
        : await locate(page, target).ariaSnapshot({ mode: "ai" });
      return result(`${await pageLine(page)}\n\n\`\`\`yaml\n${cap(snapshot, MAX_SNAPSHOT)}\n\`\`\``, { url: page.url(), snapshot });
    },
  }),
  defineTool({
    name: "browser_screenshot",
    title: "Screenshot",
    description:
      "Takes a screenshot of the current page, or of one element, and returns it as an image to look at. The full-size PNG is also saved in .dev-browser/screenshots/ and its path is returned.",
    inputSchema: {
      fullPage: z.boolean().optional().describe("The whole scrollable page instead of what is in view"),
      target: targetSchema.optional().describe("Only this element (a ref or selector)"),
    },
    annotations: READING,
    run: async ({ fullPage, target }, context) => {
      const { session, page } = await current(context);
      context.status("Take a screenshot");
      const shot = await screenshot(session, page, { fullPage, target });
      return result(`${await pageLine(page)}\n\nScreenshot (${shot.width}×${shot.height} as sent) saved at: ${shot.path}`, { path: shot.path }, [shot.image]);
    },
  }),
  defineTool({
    name: "browser_console",
    title: "Console messages",
    description:
      "Returns the console messages and uncaught errors of the pages, newest last, with stack traces mapped to the project's source files (via source maps) where possible.",
    inputSchema: {
      level: z.enum(["all", "problems", "error", "warning", "log", "info", "debug"]).optional().describe("problems = errors, uncaught exceptions and warnings. Default: all"),
      sinceId: z.number().int().optional().describe("Only messages after this id, from an earlier call"),
      limit: z.number().int().min(1).max(500).optional().describe("Default: 50"),
      clear: z.boolean().optional().describe("Forget the messages after returning them"),
    },
    annotations: READING,
    run: async ({ level, sinceId, limit, clear }, context) => {
      const { session } = await current(context);
      let entries = session.console.filter((entry) => sinceId === undefined || entry.id > sinceId);
      if (level === "problems") {
        entries = entries.filter(isProblem);
      } else if (level === "error") {
        entries = entries.filter((entry) => entry.level === "error" || entry.level === "pageerror");
      } else if (level !== undefined && level !== "all") {
        entries = entries.filter((entry) => entry.level === level);
      }
      const shown = entries.slice(-(limit ?? 50));
      if (clear) {
        session.console.length = 0;
      }
      return result(
        shown.length === 0 ? "No console messages." : `${entries.length > shown.length ? `Last ${shown.length} of ${entries.length}:\n` : ""}${await describeConsole(shown)}`,
        { messages: shown.map(({ id, time, level: kind, text, location, stack }) => ({ id, time, level: kind, text, location, stack })) },
      );
    },
  }),
  defineTool({
    name: "browser_click",
    title: "Click",
    description: "Clicks an element, then reports console errors and failed requests that the click caused.",
    inputSchema: {
      target: targetSchema,
      button: z.enum(["left", "right", "middle"]).optional(),
      doubleClick: z.boolean().optional(),
    },
    annotations: ACTING,
    run: async ({ target, button, doubleClick }, context) => {
      const { session, page } = await current(context);
      const since = Date.now();
      const element = locate(page, target);
      await (doubleClick ? element.dblclick({ button }) : element.click({ button }));
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      return result(`Clicked ${target}.\n\n${await pageLine(page)}\n\n${await problemsSince(session, since)}`.trim(), { url: page.url() });
    },
  }),
  defineTool({
    name: "browser_type",
    title: "Type",
    description: "Fills a text field (replacing what it held), optionally pressing Enter after.",
    inputSchema: {
      target: targetSchema,
      text: z.string(),
      submit: z.boolean().optional().describe("Press Enter after typing"),
    },
    annotations: ACTING,
    run: async ({ target, text, submit }, context) => {
      const { session, page } = await current(context);
      const since = Date.now();
      const element = locate(page, target);
      await element.fill(text);
      if (submit) {
        await element.press("Enter");
        await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      }
      return result(`Typed into ${target}${submit ? " and pressed Enter" : ""}.\n\n${await problemsSince(session, since)}`.trim());
    },
  }),
  defineTool({
    name: "browser_select",
    title: "Select an option",
    description: "Chooses options in a <select> element, by value or label.",
    inputSchema: { target: targetSchema, values: z.array(z.string()).min(1) },
    annotations: ACTING,
    run: async ({ target, values }, context) => {
      const { page } = await current(context);
      const chosen = await locate(page, target).selectOption(values);
      return result(`Selected: ${chosen.join(", ")}`);
    },
  }),
  defineTool({
    name: "browser_press",
    title: "Press a key",
    description: 'Presses a key or combination in the page, like "Escape", "Tab", "Control+S" or "ArrowDown".',
    inputSchema: { key: z.string().min(1), target: targetSchema.optional().describe("Focus this element first") },
    annotations: ACTING,
    run: async ({ key, target }, context) => {
      const { page } = await current(context);
      await (target === undefined ? page.keyboard.press(key) : locate(page, target).press(key));
      return result(`Pressed ${key}.`);
    },
  }),
  defineTool({
    name: "browser_hover",
    title: "Hover",
    description: "Moves the mouse over an element, for menus and tooltips.",
    inputSchema: { target: targetSchema },
    annotations: ACTING,
    run: async ({ target }, context) => {
      const { page } = await current(context);
      await locate(page, target).hover();
      return result(`Hovering over ${target}.`);
    },
  }),
  defineTool({
    name: "browser_wait",
    title: "Wait",
    description: "Waits until an element is visible, a text appears, the network is idle, or a number of milliseconds has passed.",
    inputSchema: {
      target: targetSchema.optional(),
      text: z.string().optional(),
      networkIdle: z.boolean().optional(),
      ms: z.number().int().min(0).max(60_000).optional(),
      timeoutMs: z.number().int().min(100).max(120_000).optional().describe("Default: 15000"),
    },
    annotations: READING,
    run: async ({ target, text, networkIdle, ms, timeoutMs }, context) => {
      const { page } = await current(context);
      const timeout = timeoutMs ?? 15_000;
      const started = Date.now();
      if (target !== undefined) {
        await locate(page, target).first().waitFor({ state: "visible", timeout });
      }
      if (text !== undefined) {
        await page.getByText(text).first().waitFor({ state: "visible", timeout });
      }
      if (networkIdle) {
        await page.waitForLoadState("networkidle", { timeout });
      }
      if (ms !== undefined) {
        await page.waitForTimeout(ms);
      }
      return result(`Done after ${Date.now() - started} ms.`);
    },
  }),
  defineTool({
    name: "browser_reload",
    title: "Reload",
    description: "Reloads the current page, for example to check a change after the dev server rebuilt. Reports console errors and failed requests from loading it.",
    inputSchema: { hard: z.boolean().optional().describe("Bypass the cache") },
    annotations: ACTING,
    run: async ({ hard }, context) => {
      const { session, page } = await current(context);
      const since = Date.now();
      if (hard) {
        const cdp = await session.cdp(page);
        await cdp.send("Page.reload", { ignoreCache: true });
        await page.waitForLoadState("load");
      } else {
        await page.reload();
      }
      await settle(page);
      return result(`${await pageLine(page)}\n\n${(await problemsSince(session, since)) || "No console errors or failed requests while loading."}`);
    },
  }),
  defineTool({
    name: "browser_tabs",
    title: "Tabs",
    description: "Lists the open tabs, opens a new one, switches to one or closes one.",
    inputSchema: {
      action: z.enum(["list", "new", "switch", "close"]),
      index: z.number().int().min(0).optional().describe("For switch and close: the tab's index from list"),
      url: z.string().optional().describe("For new: a page to open in it"),
    },
    annotations: ACTING,
    run: async ({ action, index, url }, context) => {
      const { session } = await current(context);
      if (action === "new") {
        if (url !== undefined && !isAllowedUrl(url)) {
          return result(refusal(url));
        }
        const created = await session.newPage();
        if (url !== undefined) {
          await created.goto(url);
        }
      } else if (action === "switch" || action === "close") {
        const pages = session.pages();
        const chosen = index === undefined ? undefined : pages[index];
        if (chosen === undefined) {
          return result(`There is no tab ${index}. There are ${pages.length}.`);
        }
        if (action === "close") {
          await chosen.close();
        } else {
          session.setCurrent(chosen);
          await chosen.bringToFront();
        }
      }
      const active = await session.page();
      const pages = session.pages();
      const lines = await Promise.all(pages.map(async (tab, position) => `${tab === active ? "→" : " "} ${position}: ${await pageLine(tab)}`));
      return result(lines.join("\n"), { tabs: pages.map((tab, position) => ({ index: position, url: tab.url(), current: tab === active })) });
    },
  }),
];
