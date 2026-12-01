/**
 * Where the dev browser keeps its files: screenshots, visual baselines and diffs, the browser profile and the dev
 * server settings. DEV_BROWSER_DIR, or .dev-browser in the workspace the client reports, or in the current folder.
 */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ToolContext } from "../../shared/progress.ts";

let chosen: string | undefined;

/**
 * Decides the folder once, at the first call that needs it, when the client's workspace can be asked.
 */
export async function resolveDir(context?: ToolContext): Promise<string> {
  if (chosen !== undefined) {
    return chosen;
  }
  const configured = (process.env.DEV_BROWSER_DIR ?? "").trim();
  const roots = configured === "" && context !== undefined ? await context.roots() : [];
  chosen = resolve(configured || join(roots[0] ?? process.cwd(), ".dev-browser"));
  mkdirSync(chosen, { recursive: true });
  // Nothing in here belongs in the project's git history, without changing the project's own .gitignore.
  const ignore = join(chosen, ".gitignore");
  if (!existsSync(ignore)) {
    writeFileSync(ignore, "# Made by the dev-browser MCP server: screenshots, baselines and a browser profile.\n*\n");
  }
  return chosen;
}

/**
 * @returns The folder, which must have been resolved already
 */
export function dir(): string {
  if (chosen === undefined) {
    throw new Error("The dev-browser folder has not been chosen yet");
  }
  return chosen;
}

export function subdir(name: string): string {
  const path = join(dir(), name);
  mkdirSync(path, { recursive: true });
  return path;
}

/** A file name that sorts by time, like 2026-12-02T10-15-03-120 */
export function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
}

/** Keeps a name usable as a file name. */
export function safeName(name: string): string {
  return name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "unnamed";
}
