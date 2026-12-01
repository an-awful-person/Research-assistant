/**
 * Maps the places in stack traces and console messages, which point into the scripts the dev server serves, back to the
 * source files of the project, with the scripts' source maps. Only scripts from allowed hosts are read.
 */
import { SourceMapConsumer, type RawSourceMap } from "source-map-js";
import { isAllowedUrl } from "./allow.ts";

const MAX_SCRIPT_BYTES = 20_000_000;
const CACHE_SIZE = 50;
/** A place in a script: http://localhost:5173/src/App.tsx?t=123:12:5 */
const LOCATION = /(https?:\/\/[^\s()'"]+?):(\d+):(\d+)/g;

const cache = new Map<string, Promise<SourceMapConsumer | undefined>>();

async function fetchText(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      return undefined;
    }
    const text = await response.text();
    return text.length > MAX_SCRIPT_BYTES ? undefined : text;
  } catch {
    return undefined;
  }
}

async function loadMap(scriptUrl: string): Promise<SourceMapConsumer | undefined> {
  const script = await fetchText(scriptUrl);
  const reference = script?.match(/\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/m)?.[1];
  if (reference === undefined) {
    return undefined;
  }
  let raw: string | undefined;
  if (reference.startsWith("data:")) {
    const [header, data] = reference.split(",", 2);
    raw = header.includes(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  } else {
    const mapUrl = new URL(reference, scriptUrl).href;
    raw = isAllowedUrl(mapUrl) ? await fetchText(mapUrl) : undefined;
  }
  if (raw === undefined) {
    return undefined;
  }
  try {
    return new SourceMapConsumer(JSON.parse(raw) as RawSourceMap);
  } catch {
    return undefined;
  }
}

function mapFor(scriptUrl: string): Promise<SourceMapConsumer | undefined> {
  let map = cache.get(scriptUrl);
  if (map === undefined) {
    map = loadMap(scriptUrl);
    cache.set(scriptUrl, map);
    if (cache.size > CACHE_SIZE) {
      cache.delete(cache.keys().next().value as string);
    }
  }
  return map;
}

/**
 * Makes a source map's file name look like a path in the project, like src/App.tsx.
 */
function projectPath(source: string): string {
  return source
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^(vite|rollup|turbopack|file):\/+/, "/")
    .replace(/^https?:\/\/[^/]+\//, "")
    .replace(/^(\.\.?\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\?.*$/, "");
}

/**
 * @param url The script, as served
 * @returns The place in the source file, like src/App.tsx:12:5, or undefined if there is no source map for it
 */
export async function original(url: string, line: number, column: number): Promise<string | undefined> {
  const scriptUrl = url.replace(/#.*$/, "");
  if (!isAllowedUrl(scriptUrl)) {
    return undefined;
  }
  const map = await mapFor(scriptUrl);
  if (map === undefined) {
    return undefined;
  }
  const position = map.originalPositionFor({ line: line, column: Math.max(0, column - 1) });
  if (position.source === null || position.line === null) {
    return undefined;
  }
  return `${projectPath(position.source)}:${position.line}:${(position.column ?? 0) + 1}`;
}

/**
 * Adds the source file and line after every place in a text that a source map knows, like
 * "at App (http://localhost:5173/src/App.tsx:40:11 → src/App.tsx:12:5)".
 */
export async function mapLocations(text: string): Promise<string> {
  const matches = [...text.matchAll(LOCATION)];
  if (matches.length === 0) {
    return text;
  }
  const mapped = await Promise.all(matches.map((match) => original(match[1], Number(match[2]), Number(match[3]))));
  let result = "";
  let last = 0;
  matches.forEach((match, index) => {
    const end = (match.index ?? 0) + match[0].length;
    result += text.slice(last, end) + (mapped[index] === undefined ? "" : ` → ${mapped[index]}`);
    last = end;
  });
  return result + text.slice(last);
}
