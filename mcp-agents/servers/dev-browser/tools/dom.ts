/**
 * dom: find elements, see their computed styles and the CSS rules behind them, run code in the page, and look at
 * cookies and storage.
 */
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import { cap, current, locate, result, targetSchema } from "../helpers.ts";

const MAX_MATCHES = 20;
const MAX_RESULT = 20_000;
const DEFAULT_PROPERTIES = [
  "display", "position", "top", "left", "width", "height", "margin", "padding", "box-sizing", "overflow",
  "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "visibility", "opacity",
  "z-index", "flex-direction", "justify-content", "align-items", "gap", "grid-template-columns", "transform",
];
const MARK = "data-dev-browser-inspect";

/** The stylesheets of each DevTools session, which it only announces once, when CSS is first enabled. */
const stylesheets = new WeakMap<object, Map<string, string>>();

type CssProperty = { name: string; value: string; important?: boolean; disabled?: boolean; parsedOk?: boolean };
type CssRule = {
  selectorList: { text: string };
  origin: string;
  styleSheetId?: string;
  style: { cssProperties: CssProperty[]; range?: { startLine: number } };
};

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const domTools: ToolDefinition<any>[] = [
  defineTool({
    name: "dom_query",
    title: "Find elements",
    description: `Finds the elements matching a selector (at most ${MAX_MATCHES}) and returns, for each, its tag, id, classes, text, main attributes, position and size, and whether it is visible.`,
    inputSchema: { target: targetSchema },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ target }, context) => {
      const { page } = await current(context);
      const locator = locate(page, target);
      const total = await locator.count();
      const elements = await locator.evaluateAll((nodes, max) =>
        nodes.slice(0, max).map((node) => {
          const element = node as HTMLElement;
          const box = element.getBoundingClientRect();
          const attributes: Record<string, string> = {};
          for (const attribute of Array.from(element.attributes)) {
            if (!["class", "style", "id"].includes(attribute.name)) {
              attributes[attribute.name] = attribute.value.slice(0, 200);
            }
          }
          return {
            tag: element.tagName.toLowerCase(),
            id: element.id || undefined,
            classes: element.className && typeof element.className === "string" ? element.className.split(/\s+/).filter(Boolean) : [],
            text: (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
            attributes,
            box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
            visible: typeof element.checkVisibility === "function" ? element.checkVisibility() : box.width > 0 && box.height > 0,
          };
        }), MAX_MATCHES);
      const lines = elements.map((element, index) =>
        `${index + 1}. <${element.tag}${element.id ? `#${element.id}` : ""}${element.classes.length ? `.${element.classes.join(".")}` : ""}> ${element.visible ? "" : "(hidden) "}` +
        `${element.box.width}×${element.box.height} at ${element.box.x},${element.box.y}` +
        `${element.text ? ` — "${element.text}"` : ""}${Object.keys(element.attributes).length ? `\n   ${Object.entries(element.attributes).map(([name, value]) => `${name}="${value}"`).join(" ")}` : ""}`,
      );
      return result(
        total === 0 ? `Nothing matches ${target}.` : `${total} match${total === 1 ? "" : "es"}${total > MAX_MATCHES ? `, first ${MAX_MATCHES} shown` : ""}:\n${lines.join("\n")}`,
        { total, elements },
      );
    },
  }),
  defineTool({
    name: "dom_styles",
    title: "Computed styles and CSS rules",
    description:
      "For one element: its computed styles, and the CSS rules that apply to it in order of precedence, with their selector, stylesheet and line. Use it to find out why something looks or is placed the way it is.",
    inputSchema: {
      target: targetSchema,
      properties: z.array(z.string()).optional().describe("The CSS properties to report, like ['display', 'margin-top']. Default: the common layout and text properties"),
      includeBrowserDefaults: z.boolean().optional().describe("Also list the browser's own default rules"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ target, properties, includeBrowserDefaults }, context) => {
      const { session, page } = await current(context);
      const wanted: string[] = properties ?? DEFAULT_PROPERTIES;
      const element = locate(page, target).first();
      const computed = await element.evaluate((node, names) => {
        const style = getComputedStyle(node as Element);
        return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
      }, wanted);

      // The rules come from DevTools, which finds the element by a mark that is removed again.
      const cdp = await session.cdp(page);
      let sheets = stylesheets.get(cdp);
      if (sheets === undefined) {
        const known = new Map<string, string>();
        sheets = known;
        stylesheets.set(cdp, known);
        cdp.on("CSS.styleSheetAdded", (event: { header: { styleSheetId: string; sourceURL: string } }) => known.set(event.header.styleSheetId, event.header.sourceURL));
        await cdp.send("DOM.enable");
        await cdp.send("CSS.enable");
      }
      const mark = `m${Date.now()}`;
      await element.evaluate((node, [name, value]) => (node as Element).setAttribute(name, value), [MARK, mark]);
      let rules: CssRule[] = [];
      let inline: CssProperty[] = [];
      try {
        const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
        const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[${MARK}="${mark}"]` });
        const matched = (await cdp.send("CSS.getMatchedStylesForNode", { nodeId })) as unknown as {
          matchedCSSRules?: { rule: CssRule }[];
          inlineStyle?: { cssProperties: CssProperty[] };
        };
        rules = (matched.matchedCSSRules ?? []).map((match) => match.rule).reverse();
        inline = matched.inlineStyle?.cssProperties.filter((property) => property.value !== "" && property.parsedOk !== false) ?? [];
      } finally {
        await element.evaluate((node, name) => (node as Element).removeAttribute(name), MARK).catch(() => undefined);
      }

      const relevant = (property: CssProperty) =>
        properties === undefined || wanted.some((name) => property.name === name || property.name.startsWith(`${name}-`) || name.startsWith(`${property.name}-`));
      const ruleLines = rules
        .filter((rule) => includeBrowserDefaults || rule.origin !== "user-agent")
        .map((rule) => {
          const declared = rule.style.cssProperties.filter((property) => property.value !== "" && property.parsedOk !== false && !property.disabled && relevant(property));
          if (declared.length === 0) {
            return undefined;
          }
          const sheet = rule.styleSheetId === undefined ? rule.origin : sheets!.get(rule.styleSheetId) || "inline <style>";
          const line = rule.style.range === undefined ? "" : `:${rule.style.range.startLine + 1}`;
          return `- \`${rule.selectorList.text}\` (${sheet}${line})\n${declared.map((property) => `    ${property.name}: ${property.value}${property.important ? " !important" : ""}`).join("\n")}`;
        })
        .filter((line): line is string => line !== undefined);

      return result(
        [
          `### Computed\n${Object.entries(computed).map(([name, value]) => `${name}: ${value}`).join("\n")}`,
          inline.length ? `### Inline style (wins over the rules)\n${inline.filter(relevant).map((property) => `${property.name}: ${property.value}`).join("\n")}` : "",
          `### Rules, strongest first\n${ruleLines.join("\n") || "(none that set these properties)"}`,
        ].filter((part) => part !== "").join("\n\n"),
        { computed, rules: ruleLines },
      );
    },
  }),
  defineTool({
    name: "page_evaluate",
    title: "Run JavaScript in the page",
    description:
      "Runs a JavaScript expression in the current page and returns its result as JSON (promises are awaited). For example: document.querySelectorAll('li').length, or window.store.getState(). Can change the page.",
    inputSchema: { expression: z.string().min(1) },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ expression }, context) => {
      const { page } = await current(context);
      try {
        const value = await page.evaluate(expression);
        const text = value === undefined ? "undefined" : JSON.stringify(value, null, 2);
        return result(`\`\`\`json\n${cap(text ?? String(value), MAX_RESULT)}\n\`\`\``, { value });
      } catch (error) {
        return result(`The expression threw: ${error instanceof Error ? error.message : error}`, { error: String(error) });
      }
    },
  }),
  defineTool({
    name: "storage",
    title: "Cookies and storage",
    description: "Shows or clears the cookies, localStorage or sessionStorage of the current page's site.",
    inputSchema: {
      action: z.enum(["get", "clear"]),
      kind: z.enum(["cookies", "local", "session"]),
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    run: async ({ action, kind }, context) => {
      const { session, page } = await current(context);
      if (kind === "cookies") {
        if (action === "clear") {
          await session.context.clearCookies({ domain: new URL(page.url()).hostname });
          return result("The cookies of this site were cleared.");
        }
        const cookies = await session.context.cookies(page.url());
        return result(
          cookies.length === 0 ? "No cookies." : cookies.map((cookie) => `- ${cookie.name} = ${cap(cookie.value, 200)} (${cookie.domain}${cookie.path}${cookie.httpOnly ? ", httpOnly" : ""}${cookie.secure ? ", secure" : ""}${cookie.expires > 0 ? `, expires ${new Date(cookie.expires * 1000).toISOString()}` : ", session"})`).join("\n"),
          { cookies },
        );
      }
      const storageName = kind === "local" ? "localStorage" : "sessionStorage";
      if (action === "clear") {
        await page.evaluate((name) => (window as unknown as Record<string, Storage>)[name].clear(), storageName);
        return result(`${storageName} of this site was cleared.`);
      }
      const items = await page.evaluate((name) => Object.fromEntries(Object.entries((window as unknown as Record<string, Storage>)[name])), storageName);
      const entries = Object.entries(items);
      return result(entries.length === 0 ? `${storageName} is empty.` : entries.map(([key, value]) => `- ${key} = ${cap(String(value), 500)}`).join("\n"), { items });
    },
  }),
];
