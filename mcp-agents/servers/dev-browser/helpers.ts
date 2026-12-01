/**
 * What the tools of the dev browser have in common.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import { z } from "zod";
import type { AgentResult } from "../../shared/format.ts";
import type { ToolContext } from "../../shared/progress.ts";
import { browser, type ConsoleEntry, type Session } from "./browser.ts";
import { resolveDir, subdir, timestamp } from "./files.ts";
import { mapLocations } from "./sourceMaps.ts";

/** Element references from browser_snapshot look like e12. */
const REF = /^e\d+$/;

export const targetSchema = z
  .string()
  .min(1)
  .describe('The element: a ref from browser_snapshot like "e12", or a Playwright selector like "#save", "text=Log in" or "role=button[name=\\"Save\\"]".');

export function maxImage(): number {
  const value = Number.parseInt(process.env.DEV_BROWSER_MAX_IMAGE ?? "", 10);
  return Number.isFinite(value) && value >= 200 ? value : 1280;
}

/**
 * The browser and its current page, after making sure the folder for its files is chosen.
 */
export async function current(context: ToolContext): Promise<{ session: Session; page: Page }> {
  await resolveDir(context);
  const session = await browser();
  session.warnings.splice(0).forEach((warning) => context.warn(warning));
  return { session, page: await session.page() };
}

export function locate(page: Page, target: string): Locator {
  return REF.test(target.trim()) ? page.locator(`aria-ref=${target.trim()}`) : page.locator(target);
}

/**
 * @returns The console messages and uncaught errors, with their places mapped to the project's source files
 */
export async function describeConsole(entries: ConsoleEntry[]): Promise<string> {
  const lines = await Promise.all(
    entries.map(async (entry) => {
      const where = entry.location === undefined ? "" : ` (${await mapLocations(entry.location)})`;
      const stack = entry.stack === undefined ? "" : `\n${(await mapLocations(entry.stack)).split("\n").slice(1, 9).map((line) => `      ${line.trim()}`).join("\n")}`;
      const time = new Date(entry.time).toISOString().slice(11, 23);
      return `- [${entry.id}] ${time} **${entry.level}**: ${entry.text.slice(0, 2000)}${where}${stack}`;
    }),
  );
  return lines.join("\n");
}

export function isProblem(entry: ConsoleEntry): boolean {
  return entry.level === "error" || entry.level === "pageerror" || entry.level === "warning";
}

/**
 * Takes a screenshot, saves the full-size PNG, and returns a JPEG that fits a vision model.
 */
export async function screenshot(
  session: Session,
  page: Page,
  options: { fullPage?: boolean; target?: string; name?: string },
): Promise<{ path: string; image: { data: string; mimeType: string }; width: number; height: number }> {
  const png = options.target !== undefined
    ? await locate(page, options.target).screenshot({ type: "png", scale: "css" })
    : await page.screenshot({ type: "png", fullPage: options.fullPage ?? false, scale: "css" });
  const path = join(subdir("screenshots"), `${timestamp()}${options.name ? `-${options.name}` : ""}.png`);
  writeFileSync(path, png);
  const jpeg = await session.toJpeg(png, maxImage());
  return { path, image: { data: jpeg.data, mimeType: "image/jpeg" }, width: jpeg.width, height: jpeg.height };
}

/** A short description of the page, at the top of most results. */
export async function pageLine(page: Page): Promise<string> {
  const title = await page.title().catch(() => "");
  return `**${title || "(no title)"}** — ${page.url()}`;
}

export function result(markdown: string, data: Record<string, unknown> = {}, images?: AgentResult["images"]): AgentResult {
  return { markdown, data, images };
}

/** Keeps long text within what a model can use. */
export function cap(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n… (${text.length - max} more characters cut off)`;
}
