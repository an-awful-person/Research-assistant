/**
 * visual: screen sizes and colour schemes, and comparing how the page looks against a saved baseline.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../../../shared/serve.ts";
import { safeName, subdir, timestamp } from "../files.ts";
import { current, locate, maxImage, pageLine, result, targetSchema } from "../helpers.ts";

const PRESETS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, isMobile: true },
  laptop: { width: 1280, height: 800, deviceScaleFactor: 1, isMobile: false },
  desktop: { width: 1920, height: 1080, deviceScaleFactor: 1, isMobile: false },
};

async function capture(page: Awaited<ReturnType<typeof current>>["page"], target: string | undefined, fullPage: boolean | undefined): Promise<Buffer> {
  return target !== undefined
    ? locate(page, target).screenshot({ type: "png", scale: "css", animations: "disabled", caret: "hide" })
    : page.screenshot({ type: "png", scale: "css", fullPage: fullPage ?? false, animations: "disabled", caret: "hide" });
}

/**
 * @returns The bounding box of the pixels that differ, in a 4×4 grid of where on the image they are
 */
function differentAreas(diff: PNG): { box?: { x: number; y: number; width: number; height: number }; areas: string[] } {
  let minX = diff.width, minY = diff.height, maxX = -1, maxY = -1;
  const grid = new Array(16).fill(0);
  for (let y = 0; y < diff.height; y++) {
    for (let x = 0; x < diff.width; x++) {
      const offset = (y * diff.width + x) * 4;
      // pixelmatch paints differences red.
      if (diff.data[offset] === 255 && diff.data[offset + 1] === 0 && diff.data[offset + 2] === 0) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        grid[Math.min(3, Math.floor((y / diff.height) * 4)) * 4 + Math.min(3, Math.floor((x / diff.width) * 4))]++;
      }
    }
  }
  if (maxX < 0) {
    return { areas: [] };
  }
  const rows = ["top", "upper middle", "lower middle", "bottom"];
  const columns = ["left", "centre-left", "centre-right", "right"];
  const areas = grid
    .map((count, index) => ({ count, name: `${rows[Math.floor(index / 4)]} ${columns[index % 4]}` }))
    .filter((cell) => cell.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((cell) => cell.name);
  return { box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, areas };
}

// Each tool has its own input shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const visualTools: ToolDefinition<any>[] = [
  defineTool({
    name: "viewport_set",
    title: "Screen size and colour scheme",
    description:
      "Changes the screen size of the current tab (presets: mobile, tablet, laptop, desktop, or width and height), and the preferred colour scheme and reduced motion, to check responsive layouts and dark mode.",
    inputSchema: {
      preset: z.enum(["mobile", "tablet", "laptop", "desktop"]).optional(),
      width: z.number().int().min(200).max(4000).optional(),
      height: z.number().int().min(200).max(4000).optional(),
      colorScheme: z.enum(["light", "dark", "no-preference"]).optional(),
      reducedMotion: z.enum(["reduce", "no-preference"]).optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ preset, width, height, colorScheme, reducedMotion }, context) => {
      const { session, page } = await current(context);
      const chosen = preset === undefined ? undefined : PRESETS[preset as keyof typeof PRESETS];
      const size = { width: width ?? chosen?.width ?? page.viewportSize()?.width ?? 1280, height: height ?? chosen?.height ?? page.viewportSize()?.height ?? 800 };
      await page.setViewportSize(size);
      if (chosen !== undefined) {
        // The device pixel ratio and touch need DevTools: Playwright only sets them for new contexts.
        const cdp = await session.cdp(page);
        await cdp.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: chosen.deviceScaleFactor, mobile: chosen.isMobile });
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: chosen.isMobile });
      }
      if (colorScheme !== undefined || reducedMotion !== undefined) {
        await page.emulateMedia({ colorScheme: colorScheme ?? undefined, reducedMotion: reducedMotion ?? undefined });
      }
      const applied = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        dark: matchMedia("(prefers-color-scheme: dark)").matches,
        reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        devicePixelRatio: window.devicePixelRatio,
      }));
      const zoomedOut = applied.width !== size.width
        ? ` The page lays out ${applied.width} px wide instead: it has no <meta name="viewport" content="width=device-width">, so a phone shows it zoomed out.`
        : "";
      return result(
        `${await pageLine(page)}\n\nScreen ${size.width}×${size.height} (pixel ratio ${applied.devicePixelRatio}), ${applied.dark ? "dark" : "light"} colour scheme${applied.reducedMotion ? ", reduced motion" : ""}.${zoomedOut} Take a screenshot to see it.`,
        { screen: size, layout: { width: applied.width, height: applied.height }, ...applied },
      );
    },
  }),
  defineTool({
    name: "visual_baseline",
    title: "Save visual baseline",
    description: "Saves how the page (or one element) looks now, under a name, so visual_compare can show what changed later, for example after a CSS change.",
    inputSchema: {
      name: z.string().min(1).describe("Like 'header' or 'settings-page'"),
      target: targetSchema.optional(),
      fullPage: z.boolean().optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    run: async ({ name, target, fullPage }, context) => {
      const { page } = await current(context);
      const png = await capture(page, target, fullPage);
      const path = join(subdir("baselines"), `${safeName(name)}.png`);
      writeFileSync(path, png);
      const { width, height } = PNG.sync.read(png);
      return result(`Baseline "${name}" saved (${width}×${height}): ${path}`, { name, path, width, height });
    },
  }),
  defineTool({
    name: "visual_compare",
    title: "Compare with baseline",
    description:
      "Compares how the page (or element) looks now with a saved baseline. Returns how many pixels differ, where, and an image with the differences in red.",
    inputSchema: {
      name: z.string().min(1),
      target: targetSchema.optional(),
      fullPage: z.boolean().optional(),
      threshold: z.number().min(0).max(1).optional().describe("How different a pixel's colour must be to count, 0 to 1. Default 0.1"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async ({ name, target, fullPage, threshold }, context) => {
      const { session, page } = await current(context);
      const basePath = join(subdir("baselines"), `${safeName(name)}.png`);
      if (!existsSync(basePath)) {
        return result(`There is no baseline "${name}". Save one with visual_baseline first.`);
      }
      const before = PNG.sync.read(readFileSync(basePath));
      const now = PNG.sync.read(await capture(page, target, fullPage));
      if (before.width !== now.width || before.height !== now.height) {
        return result(`The size changed from ${before.width}×${before.height} to ${now.width}×${now.height}, so the pixels can't be compared one to one. Take a screenshot to look at it, or save a new baseline.`, { sizeChanged: true });
      }
      const diff = new PNG({ width: now.width, height: now.height });
      const changed = pixelmatch(before.data, now.data, diff.data, now.width, now.height, { threshold: threshold ?? 0.1, diffColor: [255, 0, 0] });
      const percent = (changed / (now.width * now.height)) * 100;
      if (changed === 0) {
        return result(`No visible difference with baseline "${name}".`, { changed: 0, percent: 0 });
      }
      const { box, areas } = differentAreas(diff);
      const diffPng = PNG.sync.write(diff);
      const path = join(subdir("diffs"), `${timestamp()}-${safeName(name)}.png`);
      writeFileSync(path, diffPng);
      const image = await session.toJpeg(diffPng, maxImage());
      return result(
        `${changed} pixels (${percent.toFixed(2)}%) differ from baseline "${name}", mostly at the ${areas.join(", ")}` +
          `${box ? `, within ${box.width}×${box.height} at ${box.x},${box.y}` : ""}.\nThe image shows the differences in red. Saved: ${path}`,
        { changed, percent, box, areas, path },
        [{ data: image.data, mimeType: "image/jpeg" }],
      );
    },
  }),
];
