/**
 * audit: accessibility (axe-core), performance (Web Vitals and Chrome's metrics) and, if it is installed, Lighthouse.
 * All of them run on this computer; nothing is sent anywhere.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import { isAllowedUrl, refusal } from "../allow.ts";
import { current, locate, pageLine, result, targetSchema } from "../helpers.ts";

const require = createRequire(import.meta.url);
let axeSource: string | undefined;

type AxeNode = { target: string[]; html: string; failureSummary?: string };
type AxeViolation = { id: string; impact: string | null; help: string; helpUrl: string; nodes: AxeNode[] };

const IMPACT_ORDER = ["critical", "serious", "moderate", "minor"];

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const auditTools: ToolDefinition<any>[] = [
  defineTool({
    name: "audit_accessibility",
    title: "Accessibility audit",
    description:
      "Checks the current page (or one part) for accessibility problems with axe-core, like missing labels and alt text, low contrast and wrong ARIA. Returns the problems by impact, with the elements that have them.",
    inputSchema: {
      target: targetSchema.optional().describe("Only this part of the page"),
      tags: z.array(z.string()).optional().describe("axe rule tags, like ['wcag2a', 'wcag2aa']. Default: all rules"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ target, tags }, context) => {
      const { page } = await current(context);
      axeSource ??= readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
      // Through DevTools, so the page's Content-Security-Policy doesn't stop it.
      await page.evaluate(axeSource);
      let scope: string | undefined;
      if (target !== undefined) {
        const mark = String(Date.now());
        scope = `[data-dev-browser-axe="${mark}"]`;
        await locate(page, target).first().evaluate((node, value) => (node as Element).setAttribute("data-dev-browser-axe", value), mark);
      }
      context.status("Run the accessibility audit");
      const outcome = await page.evaluate(
        async ({ scope, tags }) => {
          // axe was just added to the page.
          const axe = (window as unknown as { axe: { run: (context: unknown, options: unknown) => Promise<{ violations: unknown[]; passes: unknown[]; incomplete: unknown[] }> } }).axe;
          const report = await axe.run(scope ?? document, tags ? { runOnly: { type: "tag", values: tags } } : {});
          return { violations: report.violations, passes: report.passes.length, incomplete: report.incomplete.length };
        },
        { scope, tags },
      );
      const violations = (outcome.violations as AxeViolation[]).sort((a, b) => IMPACT_ORDER.indexOf(a.impact ?? "minor") - IMPACT_ORDER.indexOf(b.impact ?? "minor"));
      if (violations.length === 0) {
        return result(`${await pageLine(page)}\n\nNo accessibility violations found (${outcome.passes} rules passed, ${outcome.incomplete} need a manual check).`, { violations: [] });
      }
      const lines = violations.map((violation) =>
        `- **${violation.impact ?? "unknown"}** ${violation.id}: ${violation.help} (${violation.nodes.length} element${violation.nodes.length === 1 ? "" : "s"})\n` +
          violation.nodes.slice(0, 5).map((node) => `    - \`${node.target.join(" ")}\`: ${node.html.slice(0, 150)}`).join("\n"),
      );
      return result(
        `${await pageLine(page)}\n\n${violations.length} kinds of accessibility problems (${outcome.passes} rules passed, ${outcome.incomplete} need a manual check):\n${lines.join("\n")}`,
        { violations: violations.map(({ id, impact, help, helpUrl, nodes }) => ({ id, impact, help, helpUrl, targets: nodes.map((node) => node.target.join(" ")) })) },
      );
    },
  }),
  defineTool({
    name: "audit_performance",
    title: "Performance metrics",
    description:
      "Measures the current page: Core Web Vitals (LCP, CLS, INP/longest interaction), load timings (TTFB, DOMContentLoaded, load), long tasks, and Chrome's counts of DOM nodes, layouts, script time and JS memory. Reload the page first for load metrics.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (_args, context) => {
      const { session, page } = await current(context);
      const vitals = await page.evaluate(async () => {
        const collect = (type: string) =>
          new Promise<PerformanceEntry[]>((resolve) => {
            const entries: PerformanceEntry[] = [];
            try {
              const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
              observer.observe({ type, buffered: true } as PerformanceObserverInit);
              setTimeout(() => {
                observer.disconnect();
                resolve(entries);
              }, 300);
            } catch {
              resolve(entries);
            }
          });
        const [lcp, shifts, events, longTasks] = await Promise.all([collect("largest-contentful-paint"), collect("layout-shift"), collect("event"), collect("longtask")]);
        const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        const paint = performance.getEntriesByType("paint");
        const lastLcp = lcp.at(-1) as (PerformanceEntry & { element?: Element; size?: number }) | undefined;
        return {
          lcpMs: lastLcp ? Math.round(lastLcp.startTime) : null,
          lcpElement: lastLcp?.element ? lastLcp.element.tagName.toLowerCase() + (lastLcp.element.id ? `#${lastLcp.element.id}` : "") : null,
          cls: Number(shifts.filter((entry) => !(entry as unknown as { hadRecentInput: boolean }).hadRecentInput).reduce((sum, entry) => sum + (entry as unknown as { value: number }).value, 0).toFixed(4)),
          longestInteractionMs: events.length ? Math.round(Math.max(...events.map((entry) => entry.duration))) : null,
          firstContentfulPaintMs: Math.round(paint.find((entry) => entry.name === "first-contentful-paint")?.startTime ?? 0) || null,
          ttfbMs: navigation ? Math.round(navigation.responseStart) : null,
          domContentLoadedMs: navigation ? Math.round(navigation.domContentLoadedEventEnd) : null,
          loadMs: navigation ? Math.round(navigation.loadEventEnd) : null,
          transferKb: navigation ? Math.round(navigation.transferSize / 1024) : null,
          resources: performance.getEntriesByType("resource").length,
          longTasks: longTasks.length,
          longTasksMs: Math.round(longTasks.reduce((sum, entry) => sum + entry.duration, 0)),
        };
      });
      const cdp = await session.cdp(page);
      await cdp.send("Performance.enable");
      const { metrics } = (await cdp.send("Performance.getMetrics")) as { metrics: { name: string; value: number }[] };
      const metric = (name: string) => metrics.find((item) => item.name === name)?.value ?? 0;
      const chrome = {
        domNodes: metric("Nodes"),
        jsHeapUsedMb: Number((metric("JSHeapUsedSize") / 1024 / 1024).toFixed(1)),
        layouts: metric("LayoutCount"),
        styleRecalcs: metric("RecalcStyleCount"),
        scriptSeconds: Number(metric("ScriptDuration").toFixed(3)),
        layoutSeconds: Number(metric("LayoutDuration").toFixed(3)),
        eventListeners: metric("JSEventListeners"),
      };
      const rate = (value: number | null, good: number, poor: number) => (value === null ? "" : value <= good ? " (good)" : value <= poor ? " (needs improvement)" : " (poor)");
      return result(
        [
          await pageLine(page),
          "### Web Vitals",
          `- LCP: ${vitals.lcpMs ?? "n/a"} ms${rate(vitals.lcpMs, 2500, 4000)}${vitals.lcpElement ? ` — ${vitals.lcpElement}` : ""}`,
          `- CLS: ${vitals.cls}${rate(vitals.cls, 0.1, 0.25)}`,
          `- Longest interaction (INP estimate): ${vitals.longestInteractionMs ?? "no interactions yet"}${vitals.longestInteractionMs === null ? "" : ` ms${rate(vitals.longestInteractionMs, 200, 500)}`}`,
          `- FCP: ${vitals.firstContentfulPaintMs ?? "n/a"} ms, TTFB: ${vitals.ttfbMs ?? "n/a"} ms, DOMContentLoaded: ${vitals.domContentLoadedMs ?? "n/a"} ms, load: ${vitals.loadMs ?? "n/a"} ms`,
          `- ${vitals.resources} resources, ${vitals.transferKb ?? "?"} kB document; ${vitals.longTasks} long tasks taking ${vitals.longTasksMs} ms`,
          "### Chrome",
          `- ${chrome.domNodes} DOM nodes, ${chrome.eventListeners} event listeners, ${chrome.jsHeapUsedMb} MB JS heap`,
          `- ${chrome.layouts} layouts (${chrome.layoutSeconds} s), ${chrome.styleRecalcs} style recalculations, ${chrome.scriptSeconds} s of script`,
        ].join("\n"),
        { vitals, chrome },
      );
    },
  }),
  defineTool({
    name: "audit_lighthouse",
    title: "Lighthouse",
    description:
      "Runs Lighthouse on a page (default: the current one) on this computer and returns the scores for performance, accessibility, best practices and SEO, with the most important failed audits. Takes 20 to 60 seconds.",
    inputSchema: {
      url: z.string().optional().describe("Default: the current page"),
      categories: z.array(z.enum(["performance", "accessibility", "best-practices", "seo"])).optional(),
      formFactor: z.enum(["desktop", "mobile"]).optional().describe("Default: desktop"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ url, categories, formFactor }, context) => {
      const { session, page } = await current(context);
      const address = url ?? page.url();
      if (!isAllowedUrl(address) || !/^https?:/.test(address)) {
        return result(address.startsWith("about:") ? "Open a page first, or give a url." : refusal(address));
      }
      let lighthouse: (url: string, flags: Record<string, unknown>, config?: Record<string, unknown>) => Promise<{ lhr: LighthouseResult } | undefined>;
      try {
        const name = "lighthouse";
        lighthouse = (await import(name)).default;
      } catch {
        return result("Lighthouse is not installed with this server. Install it in mcp-agents with: npm install lighthouse (it is optional). audit_performance and audit_accessibility work without it.");
      }
      context.status(`Run Lighthouse on ${address}`);
      const desktop = (formFactor ?? "desktop") === "desktop";
      const outcome = await lighthouse(
        address,
        { port: session.debuggingPort, output: "json", logLevel: "error", onlyCategories: categories },
        {
          extends: "lighthouse:default",
          settings: desktop
            ? { formFactor: "desktop", screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }, throttlingMethod: "simulate" }
            : { formFactor: "mobile" },
        },
      );
      if (outcome === undefined) {
        return result("Lighthouse returned no result.");
      }
      const lhr = outcome.lhr;
      const scores = Object.values(lhr.categories).map((category) => `- **${category.title}**: ${category.score === null ? "n/a" : Math.round(category.score * 100)}`);
      const failed = Object.values(lhr.audits)
        .filter((audit) => audit.score !== null && audit.score < 0.9 && audit.scoreDisplayMode !== "informative" && audit.scoreDisplayMode !== "notApplicable")
        .sort((a, b) => (a.score ?? 1) - (b.score ?? 1))
        .slice(0, 15)
        .map((audit) => `- ${audit.title}${audit.displayValue ? ` — ${audit.displayValue}` : ""} (score ${Math.round((audit.score ?? 0) * 100)})`);
      return result(
        [`Lighthouse (${desktop ? "desktop" : "mobile"}) for ${address}`, "### Scores", ...scores, "### To improve", ...(failed.length ? failed : ["Nothing important."])].join("\n"),
        { scores: Object.fromEntries(Object.entries(lhr.categories).map(([key, category]) => [key, category.score])), failed },
      );
    },
  }),
];

type LighthouseResult = {
  categories: Record<string, { title: string; score: number | null }>;
  audits: Record<string, { title: string; score: number | null; scoreDisplayMode: string; displayValue?: string }>;
};
