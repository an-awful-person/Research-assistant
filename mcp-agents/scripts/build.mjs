#!/usr/bin/env node
/**
 * Builds the MCP servers: each one becomes a single file, dist/<server>/index.mjs, that runs with plain Node.
 *
 *   npm run build                              pick the servers in a list (all are selected to start with)
 *   npm run build -- --all                     all servers, without asking
 *   npm run build -- --only wikipedia,arxiv    these servers, without asking
 *   npm run build -- --all --docker            also build a Docker image per server: mcp-agents/<server>
 *
 * Without a terminal to ask in (CI, Docker), all servers are built unless --only says otherwise.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { SERVERS, pickServers } from "./servers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

/** Packages that can't be bundled into one file, and are installed next to the servers that use them. */
const EXTERNAL = ["pdfjs-dist", "playwright-core", "axe-core", "lighthouse"];

async function chooseServers() {
  if (option("only")) {
    return pickServers(option("only"));
  }
  if (flag("all") || !process.stdin.isTTY) {
    return SERVERS;
  }
  const { checkbox, confirm } = await import("@inquirer/prompts");
  const names = await checkbox({
    message: "Which MCP servers do you want to build?",
    choices: SERVERS.map((server) => ({
      name: `${server.name.padEnd(14)} ${server.description}${server.personalUse ? " (personal use)" : ""}`,
      value: server.name,
      checked: true,
    })),
    pageSize: SERVERS.length,
    required: true,
  });
  if (!flag("docker") && (await confirm({ message: "Also build a Docker image for each of them?", default: false }))) {
    args.push("--docker");
  }
  return pickServers(names.join(","));
}

async function buildServer(server) {
  const outdir = join(ROOT, "dist", server.name);
  rmSync(outdir, { recursive: true, force: true });
  mkdirSync(outdir, { recursive: true });

  const result = await build({
    entryPoints: [join(ROOT, "servers", server.name, "index.ts")],
    outfile: join(outdir, "index.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: EXTERNAL,
    metafile: true,
    legalComments: "none",
    logLevel: "warning",
    // Some dependencies are CommonJS and use require, which an ES module doesn't have by itself.
    banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  });

  // The externals this server really imports, so that only those are installed next to it.
  const ownPackage = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const imports = Object.values(result.metafile.outputs).flatMap((output) => output.imports.filter((entry) => entry.external).map((entry) => entry.path));
  const dependencies = Object.fromEntries(
    EXTERNAL.filter((name) => imports.some((path) => path === name || path.startsWith(`${name}/`)))
      // axe-core is read as a file, not imported, so esbuild doesn't see it.
      .concat(server.name === "dev-browser" ? ["axe-core"] : [])
      .filter((name, index, all) => all.indexOf(name) === index && name !== "lighthouse")
      .map((name) => [name, ownPackage.dependencies[name]]),
  );
  // Lighthouse is loaded by name when it is used, and is allowed to be missing.
  const optionalDependencies = server.name === "dev-browser" && ownPackage.optionalDependencies?.lighthouse
    ? { lighthouse: ownPackage.optionalDependencies.lighthouse }
    : undefined;
  writeFileSync(
    join(outdir, "package.json"),
    `${JSON.stringify({ name: `mcp-agents-${server.name}`, private: true, type: "module", bin: "index.mjs", dependencies, optionalDependencies }, null, 2)}\n`,
  );
  if (Object.keys(dependencies).length > 0) {
    // Also makes the built server run from dist/ on this computer, without the rest of the package.
    const install = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--silent"], { cwd: outdir, stdio: "inherit" });
    if (install.status !== 0) {
      throw new Error(`Could not install ${Object.keys(dependencies).join(", ")} for ${server.name}`);
    }
  }
  const size = Object.values(result.metafile.outputs).reduce((total, output) => total + output.bytes, 0);
  console.log(`✓ ${server.name.padEnd(14)} dist/${server.name}/index.mjs (${(size / 1024).toFixed(0)} kB)${Object.keys(dependencies).length ? ` + ${Object.keys(dependencies).join(", ")}` : ""}`);
}

function buildImage(server) {
  if (server.docker === false) {
    console.log(`- ${server.name}: no Docker image, it runs on your own computer`);
    return;
  }
  const tag = `mcp-agents/${server.name}`;
  console.log(`… docker image ${tag}`);
  const docker = spawnSync("docker", ["build", "--build-arg", `SERVER=${server.name}`, "--build-arg", `PORT=${server.port}`, "-t", tag, "."], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (docker.status !== 0) {
    throw new Error(`docker build failed for ${server.name}`);
  }
  console.log(`✓ ${tag}`);
}

const servers = await chooseServers();
let failed = 0;
for (const server of servers) {
  try {
    await buildServer(server);
  } catch (error) {
    failed++;
    console.error(`✗ ${server.name}: ${error instanceof Error ? error.message : error}`);
  }
}
if (failed === 0 && flag("docker")) {
  for (const server of servers) {
    try {
      buildImage(server);
    } catch (error) {
      failed++;
      console.error(`✗ ${server.name}: ${error instanceof Error ? error.message : error}`);
    }
  }
}
console.log(failed === 0 ? `\nBuilt ${servers.length} server(s).` : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
