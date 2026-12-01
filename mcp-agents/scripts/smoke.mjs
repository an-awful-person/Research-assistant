#!/usr/bin/env node
/**
 * Smoke test: starts each server, lists its tools and, with --call, runs its sample call against the real services.
 *
 *   npm run smoke                              list the tools of every server, over stdio
 *   npm run smoke -- --call                    also run one real call each (needs the LLM backend, and network)
 *   npm run smoke -- --only wikipedia,arxiv    only these servers
 *   npm run smoke -- --http                    over Streamable HTTP instead of stdio
 *   npm run smoke -- --dist                    the built servers in dist/ instead of the sources
 *
 * The servers that are only for personal use are started with PERSONAL_USE_FEEDS=true.
 */
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SERVERS, pickServers } from "./servers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

const servers = option("only") ? pickServers(option("only")) : SERVERS;
const useHttp = flag("http");
const useDist = flag("dist");
const call = flag("call");
const CALL_TIMEOUT_MS = 10 * 60 * 1000;

function entry(server) {
  return useDist ? join(ROOT, "dist", server.name, "index.mjs") : join(ROOT, "servers", server.name, "index.ts");
}

function environment(server) {
  return { ...process.env, PERSONAL_USE_FEEDS: server.personalUse ? "true" : (process.env.PERSONAL_USE_FEEDS ?? ""), ...server.env };
}

async function waitForHealth(port) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The server did not start listening on port ${port}`);
}

async function connect(server) {
  const client = new Client({ name: "mcp-agents-smoke", version: "0.1.0" });
  if (!useHttp) {
    const transport = new StdioClientTransport({ command: process.execPath, args: [entry(server)], env: environment(server), stderr: "pipe" });
    const log = [];
    transport.stderr?.on("data", (chunk) => log.push(chunk.toString()));
    await client.connect(transport);
    return { client, log, stop: () => client.close() };
  }

  const child = spawn(process.execPath, [entry(server), "--http"], { env: environment(server), stdio: ["ignore", "ignore", "pipe"] });
  const log = [];
  child.stderr.on("data", (chunk) => log.push(chunk.toString()));
  await waitForHealth(server.port);
  const headers = process.env.MCP_AUTH_TOKEN ? { Authorization: `Bearer ${process.env.MCP_AUTH_TOKEN}` } : {};
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), { requestInit: { headers } }));
  return { client, log, stop: async () => { await client.close(); child.kill(); } };
}

let failures = 0;
for (const server of servers) {
  if (!existsSync(entry(server))) {
    console.log(`✗ ${server.name}: ${entry(server)} does not exist${useDist ? ". Build it first: npm run build" : ""}`);
    failures++;
    continue;
  }
  let connection;
  try {
    connection = await connect(server);
    const { tools } = await connection.client.listTools();
    console.log(`✓ ${server.name}: ${tools.map((tool) => tool.name).join(", ")}`);

    if (call && server.checks) {
      const { run } = await import(server.checks);
      const callTool = (name, args) =>
        connection.client.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true });
      failures += await run(connection.client, callTool);
    } else if (call) {
      const started = Date.now();
      const progress = [];
      const result = await connection.client.callTool(
        { name: server.sample.tool, arguments: server.sample.args },
        undefined,
        { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true, onprogress: (update) => progress.push(update.message) },
      );
      const text = result.content.map((part) => part.text ?? "").join("\n");
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      const sources = result.structuredContent?.sources?.length ?? 0;
      console.log(`  ${result.isError ? "✗" : "✓"} ${server.sample.tool} in ${seconds}s, ${progress.length} progress updates, ${sources} sources`);
      console.log(text.split("\n").map((line) => `    | ${line}`).join("\n"));
      if (result.isError) {
        failures++;
      }
    }
  } catch (error) {
    console.log(`✗ ${server.name}: ${error instanceof Error ? error.message : error}`);
    if (connection?.log.length) {
      console.log(connection.log.join("").split("\n").map((line) => `    ! ${line}`).join("\n"));
    }
    failures++;
  } finally {
    await connection?.stop();
  }
}

console.log(failures === 0 ? "\nAll servers passed." : `\n${failures} failure(s).`);
process.exit(failures === 0 ? 0 : 1);
