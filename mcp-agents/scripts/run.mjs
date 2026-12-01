#!/usr/bin/env node
/**
 * Runs one server from its sources, for trying it out:
 *
 *   npm start -- wikipedia             over stdio
 *   npm start -- wikipedia --http      over HTTP on its own port
 *
 * Settings can come from mcp-agents/.env (see .env.example); variables that are already set take precedence.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pickServers, serverNames } from "./servers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [name, ...rest] = process.argv.slice(2);
if (name === undefined || name.startsWith("-")) {
  console.error(`Which server? npm start -- <server> [--http]\nServers: ${serverNames().join(", ")}`);
  process.exit(1);
}
const [server] = pickServers(name);

if (existsSync(join(ROOT, ".env"))) {
  process.loadEnvFile(join(ROOT, ".env"));
}
const child = spawn(process.execPath, [join(ROOT, "servers", server.name, "index.ts"), ...rest], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
