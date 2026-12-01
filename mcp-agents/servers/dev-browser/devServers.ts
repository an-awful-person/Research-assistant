/**
 * The dev servers this MCP server may start, stop and read the output of. Only configured commands can run, so the
 * model can't use this to run anything else. The configuration comes from, in this order:
 *   DEV_SERVERS                 JSON: {"app": {"command": "npm run dev", "cwd": "/path", "url": "http://localhost:5173",
 *                                      "readyPattern": "ready in", "env": {"PORT": "5173"}}}
 *   <dev-browser dir>/servers.json   the same JSON in a file
 *   DEV_SERVER_COMMAND, DEV_SERVER_CWD, DEV_SERVER_URL, DEV_SERVER_READY   one server, named "app"
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { dir } from "./files.ts";

export type DevServerConfig = {
  command: string;
  cwd?: string;
  url?: string;
  readyPattern?: string;
  env?: Record<string, string>;
  /** How long to wait until it is ready, in seconds. Default 90. */
  readyTimeout?: number;
};

type LogLine = { time: number; stream: "out" | "err" | "info"; text: string };

type Running = {
  process: ChildProcess;
  startedAt: number;
  exitCode?: number | null;
  ready: boolean;
};

const MAX_LOG_LINES = 5000;
const DEFAULT_READY_SECONDS = 90;
const STOP_GRACE_MS = 5000;

const logs = new Map<string, LogLine[]>();
const running = new Map<string, Running>();

export function configs(): Record<string, DevServerConfig> {
  const fromEnv = (process.env.DEV_SERVERS ?? "").trim();
  if (fromEnv !== "") {
    try {
      return JSON.parse(fromEnv) as Record<string, DevServerConfig>;
    } catch (error) {
      throw new Error(`DEV_SERVERS is not valid JSON: ${error instanceof Error ? error.message : error}`);
    }
  }
  const file = join(dir(), "servers.json");
  if (existsSync(file)) {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Record<string, DevServerConfig>;
    } catch (error) {
      throw new Error(`${file} is not valid JSON: ${error instanceof Error ? error.message : error}`);
    }
  }
  const command = (process.env.DEV_SERVER_COMMAND ?? "").trim();
  if (command !== "") {
    return {
      app: {
        command,
        cwd: process.env.DEV_SERVER_CWD || undefined,
        url: process.env.DEV_SERVER_URL || undefined,
        readyPattern: process.env.DEV_SERVER_READY || undefined,
      },
    };
  }
  return {};
}

export function config(name: string): DevServerConfig {
  const all = configs();
  const found = all[name];
  if (found === undefined) {
    const names = Object.keys(all);
    throw new Error(
      names.length === 0
        ? "No dev servers are configured. Tell the user to set DEV_SERVERS (or DEV_SERVER_COMMAND) in this MCP server's environment, or to create .dev-browser/servers.json."
        : `There is no dev server named "${name}". Configured: ${names.join(", ")}`,
    );
  }
  return found;
}

function log(name: string, stream: LogLine["stream"], text: string): void {
  const lines = logs.get(name) ?? [];
  text.replace(/\r\n/g, "\n").split("\n").forEach((line) => {
    if (line.trim() !== "") {
      // Colours and cursor movement mean nothing to a model.
      lines.push({ time: Date.now(), stream, text: line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "") });
    }
  });
  if (lines.length > MAX_LOG_LINES) {
    lines.splice(0, lines.length - MAX_LOG_LINES);
  }
  logs.set(name, lines);
}

async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

export function status(name: string): { running: boolean; ready: boolean; pid?: number; startedAt?: number; exitCode?: number | null } {
  const server = running.get(name);
  if (server === undefined) {
    return { running: false, ready: false };
  }
  return {
    running: server.exitCode === undefined,
    ready: server.ready,
    pid: server.process.pid,
    startedAt: server.startedAt,
    exitCode: server.exitCode,
  };
}

/**
 * Starts a configured dev server and waits until it answers at its url, or prints its readyPattern.
 * @returns What happened, for the model
 */
export async function start(name: string, onStatus: (message: string) => void): Promise<string> {
  const settings = config(name);
  const current = running.get(name);
  if (current !== undefined && current.exitCode === undefined) {
    return `${name} is already running (pid ${current.process.pid}).`;
  }
  if (settings.url !== undefined && (await answers(settings.url))) {
    return `Something already answers at ${settings.url}, so ${name} was not started again. It was not started by this MCP server, so its output can't be read here.`;
  }

  const cwd = resolve(settings.cwd ?? process.cwd());
  log(name, "info", `$ ${settings.command}   (in ${cwd})`);
  const child = spawn(settings.command, {
    cwd,
    shell: true,
    env: { ...process.env, FORCE_COLOR: "0", ...settings.env },
    // Its own process group, so that stopping it also stops what it started, like the bundler.
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const server: Running = { process: child, startedAt: Date.now(), ready: false };
  running.set(name, server);
  child.stdout?.on("data", (chunk: Buffer) => log(name, "out", chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => log(name, "err", chunk.toString()));
  child.on("exit", (code, signal) => {
    server.exitCode = code ?? null;
    log(name, "info", `exited with ${code ?? signal}`);
  });
  child.on("error", (error) => log(name, "err", `could not start: ${error.message}`));

  const pattern = settings.readyPattern === undefined ? undefined : new RegExp(settings.readyPattern, "i");
  const deadline = Date.now() + (settings.readyTimeout ?? DEFAULT_READY_SECONDS) * 1000;
  onStatus(`Starting ${name}: ${settings.command}`);
  while (Date.now() < deadline) {
    if (server.exitCode !== undefined) {
      return `${name} stopped right away (exit code ${server.exitCode}). Its last output:\n${tail(name, 30)}`;
    }
    const printedReady = pattern !== undefined && (logs.get(name) ?? []).some((line) => line.time >= server.startedAt && pattern.test(line.text));
    if (printedReady || (settings.url !== undefined && (await answers(settings.url)))) {
      server.ready = true;
      return `${name} is running${settings.url ? ` at ${settings.url}` : ""} (pid ${child.pid}). Its output so far:\n${tail(name, 15)}`;
    }
    if (pattern === undefined && settings.url === undefined && Date.now() - server.startedAt > 3000) {
      server.ready = true;
      return `${name} was started (pid ${child.pid}). It has no url or readyPattern configured, so it can't be checked when it is ready. Its output so far:\n${tail(name, 15)}`;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return `${name} was started (pid ${child.pid}) but did not get ready within ${settings.readyTimeout ?? DEFAULT_READY_SECONDS} seconds. Its last output:\n${tail(name, 30)}`;
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (process.platform !== "win32" && child.pid !== undefined) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    // Already gone.
  }
}

export async function stop(name: string): Promise<string> {
  const server = running.get(name);
  if (server === undefined || server.exitCode !== undefined) {
    return `${name} is not running.`;
  }
  killGroup(server.process, "SIGTERM");
  const deadline = Date.now() + STOP_GRACE_MS;
  while (server.exitCode === undefined && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (server.exitCode === undefined) {
    killGroup(server.process, "SIGKILL");
  }
  return `${name} was stopped.`;
}

/**
 * @returns The last lines of a dev server's output, filtered
 */
export function tail(name: string, lines: number, grep?: string, sinceMs?: number): string {
  let all = logs.get(name) ?? [];
  if (sinceMs !== undefined) {
    all = all.filter((line) => line.time >= sinceMs);
  }
  if (grep !== undefined && grep !== "") {
    const pattern = new RegExp(grep, "i");
    all = all.filter((line) => pattern.test(line.text));
  }
  return all
    .slice(-lines)
    .map((line) => `${new Date(line.time).toISOString().slice(11, 23)} ${line.stream === "err" ? "ERR " : line.stream === "info" ? "--- " : "    "}${line.text}`)
    .join("\n");
}

/** Stops every dev server this process started. Called when the MCP server stops. */
export function stopAll(): void {
  running.forEach((server) => {
    if (server.exitCode === undefined) {
      killGroup(server.process, "SIGTERM");
    }
  });
}
