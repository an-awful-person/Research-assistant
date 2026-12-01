/**
 * The one browser this server drives. It starts at the first call and stays open, so later calls see the same pages,
 * console messages, requests and login.
 *
 * It uses a Chrome, Chromium or Edge that is already installed (playwright-core never downloads one):
 *   BROWSER_PATH      the browser's executable
 *   BROWSER_CHANNEL   chrome, chrome-beta, msedge, ... (an installed branded browser)
 *   BROWSER_HEADED    true shows the window
 * Without them, the usual install locations are tried.
 */
import { existsSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type CDPSession, type Page, type Request, type Response, type Route } from "playwright-core";
import { blocksExternalRequests, isAllowedUrl } from "./allow.ts";
import { subdir } from "./files.ts";

export type ConsoleEntry = {
  id: number;
  time: number;
  /** log, info, warning, error, debug, ... or "pageerror" for an uncaught exception */
  level: string;
  text: string;
  /** Where it was logged, like http://localhost:5173/src/App.tsx:12:5 */
  location?: string;
  stack?: string;
  pageUrl: string;
};

export type RequestEntry = {
  id: number;
  time: number;
  method: string;
  url: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  failure?: string;
  blocked?: boolean;
  mocked?: boolean;
  durationMs?: number;
  request: Request;
  response?: Response;
};

export type Mock = { pattern: string; regex: RegExp; status: number; body: string; contentType: string };

const MAX_CONSOLE = 1000;
const MAX_REQUESTS = 1000;
const ACTION_TIMEOUT_MS = 15_000;
const NAVIGATION_TIMEOUT_MS = 30_000;

/** Turns off what Chrome does in the background on its own, such as updates, sync and metrics. */
const QUIET_ARGS = [
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--disable-default-apps",
  "--disable-domain-reliability",
  "--disable-client-side-phishing-detection",
  "--no-first-run",
  "--no-default-browser-check",
  "--metrics-recording-only",
  "--disable-features=OptimizationHints,MediaRouter,Translate,AutofillServerCommunication,CertificateTransparencyComponentUpdater",
];

function candidates(): string[] {
  const home = homedir();
  const local = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  const programFiles = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"]].filter((path): path is string => !!path);
  const list = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/usr/bin/microsoft-edge",
    "/usr/bin/microsoft-edge-stable",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ...programFiles.flatMap((root) => [
      join(root, "Google", "Chrome", "Application", "chrome.exe"),
      join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
    ]),
    join(local, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  // A Chromium that Playwright or another tool already put on this computer.
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || join(home, ".cache", "ms-playwright");
  try {
    readdirSync(cache)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort()
      .reverse()
      .forEach((name) => {
        list.push(join(cache, name, "chrome-linux64", "chrome"), join(cache, name, "chrome-linux", "chrome"), join(cache, name, "chrome-win", "chrome.exe"));
      });
  } catch {
    // No such folder.
  }
  return list;
}

function findBrowser(): { executablePath?: string; channel?: string } {
  const path = (process.env.BROWSER_PATH ?? "").trim();
  if (path !== "") {
    if (!existsSync(path)) {
      throw new Error(`BROWSER_PATH is ${path}, but there is no file there.`);
    }
    return { executablePath: path };
  }
  const channel = (process.env.BROWSER_CHANNEL ?? "").trim();
  if (channel !== "") {
    return { channel };
  }
  const found = candidates().find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(
      "No Chrome, Chromium or Edge was found. Install one, or set BROWSER_PATH to its executable (for example /usr/bin/chromium), " +
        "or BROWSER_CHANNEL to chrome or msedge. Nothing is downloaded automatically.",
    );
  }
  return { executablePath: found };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject(new Error("No free port"))));
    });
    server.on("error", reject);
  });
}

class Session {
  context!: BrowserContext;
  /** The browser's own DevTools port, for Lighthouse. */
  debuggingPort = 0;
  browserName = "";
  console: ConsoleEntry[] = [];
  requests: RequestEntry[] = [];
  mocks: Mock[] = [];
  private _current: Page | undefined;
  private _helper: Page | undefined;
  private _nextId = 1;
  private _requestIds = new WeakMap<Request, RequestEntry>();
  private _cdp = new WeakMap<Page, CDPSession>();
  private _throttle: { offline: boolean; latency: number; downloadThroughput: number; uploadThroughput: number } | undefined;
  warnings: string[] = [];

  async start(): Promise<void> {
    const browser = findBrowser();
    this.browserName = browser.executablePath ?? browser.channel ?? "";
    this.debuggingPort = await freePort();
    const headless = (process.env.BROWSER_HEADED ?? "").trim().toLowerCase() !== "true";
    const options = {
      ...browser,
      headless,
      args: [...QUIET_ARGS, `--remote-debugging-port=${this.debuggingPort}`],
      viewport: { width: 1280, height: 800 },
      ignoreHTTPSErrors: true,
    };
    try {
      this.context = await chromium.launchPersistentContext(subdir("profile"), options);
    } catch (error) {
      // Another window may be using the profile already. A fresh one still works, without the saved login.
      if (!/ProcessSingleton|profile.*in use|SingletonLock/i.test(String(error))) {
        throw error;
      }
      this.warnings.push("The saved browser profile is in use by another dev-browser, so a temporary profile is used: you may need to log in again.");
      this.context = await chromium.launchPersistentContext(join(tmpdir(), `dev-browser-${process.pid}`), options);
    }
    this.context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    this.context.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    await this.context.route("**/*", (route) => this.handleRoute(route));
    this.context.on("page", (page) => this.watch(page));
    this.context.pages().forEach((page) => this.watch(page));
    this.context.on("request", (request) => this.onRequest(request));
    this.context.on("response", (response) => this.onResponse(response));
    this.context.on("requestfinished", (request) => this.onFinished(request));
    this.context.on("requestfailed", (request) => this.onFailed(request));
  }

  private watch(page: Page): void {
    if (page === this._helper) {
      return;
    }
    this._current = page;
    page.on("console", (message) => {
      const location = message.location();
      this.pushConsole({
        level: message.type(),
        text: message.text(),
        location: location.url ? `${location.url}:${location.lineNumber + 1}:${location.columnNumber + 1}` : undefined,
        pageUrl: page.url(),
      });
    });
    page.on("pageerror", (error) => {
      this.pushConsole({ level: "pageerror", text: `${error.name}: ${error.message}`, stack: error.stack, pageUrl: page.url() });
    });
    page.on("close", () => {
      if (this._current === page) {
        this._current = this.pages().at(-1);
      }
    });
    if (this._throttle !== undefined) {
      void this.applyThrottle(page);
    }
  }

  private pushConsole(entry: Omit<ConsoleEntry, "id" | "time">): void {
    this.console.push({ id: this._nextId++, time: Date.now(), ...entry });
    if (this.console.length > MAX_CONSOLE) {
      this.console.splice(0, this.console.length - MAX_CONSOLE);
    }
  }

  private async handleRoute(route: Route): Promise<void> {
    const request = route.request();
    const url = request.url();
    const mock = this.mocks.find((candidate) => candidate.regex.test(url));
    if (mock !== undefined) {
      const entry = this._requestIds.get(request);
      if (entry !== undefined) {
        entry.mocked = true;
      }
      await route.fulfill({ status: mock.status, body: mock.body, contentType: mock.contentType });
      return;
    }
    if (!isAllowedUrl(url) && (blocksExternalRequests() || request.isNavigationRequest())) {
      const entry = this._requestIds.get(request);
      if (entry !== undefined) {
        entry.blocked = true;
      }
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  }

  private onRequest(request: Request): void {
    const entry: RequestEntry = {
      id: this._nextId++,
      time: Date.now(),
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      request: request,
    };
    this._requestIds.set(request, entry);
    this.requests.push(entry);
    if (this.requests.length > MAX_REQUESTS) {
      this.requests.splice(0, this.requests.length - MAX_REQUESTS);
    }
  }

  private onResponse(response: Response): void {
    const entry = this._requestIds.get(response.request());
    if (entry !== undefined) {
      entry.response = response;
      entry.status = response.status();
      entry.statusText = response.statusText();
    }
  }

  private onFinished(request: Request): void {
    const entry = this._requestIds.get(request);
    if (entry !== undefined) {
      entry.durationMs = Date.now() - entry.time;
    }
  }

  private onFailed(request: Request): void {
    const entry = this._requestIds.get(request);
    if (entry !== undefined) {
      entry.durationMs = Date.now() - entry.time;
      entry.failure = entry.blocked ? "blocked: not an allowed host" : (request.failure()?.errorText ?? "failed");
    }
  }

  pages(): Page[] {
    return this.context.pages().filter((page) => page !== this._helper);
  }

  async page(): Promise<Page> {
    if (this._current === undefined || this._current.isClosed()) {
      this._current = this.pages().at(-1) ?? (await this.context.newPage());
    }
    return this._current;
  }

  setCurrent(page: Page): void {
    this._current = page;
  }

  async newPage(): Promise<Page> {
    const page = await this.context.newPage();
    this._current = page;
    return page;
  }

  async cdp(page: Page): Promise<CDPSession> {
    let session = this._cdp.get(page);
    if (session === undefined) {
      session = await this.context.newCDPSession(page);
      this._cdp.set(page, session);
    }
    return session;
  }

  async setThrottle(throttle: Session["_throttle"]): Promise<void> {
    this._throttle = throttle;
    await this.context.setOffline(throttle?.offline ?? false);
    await Promise.all(this.pages().map((page) => this.applyThrottle(page)));
  }

  private async applyThrottle(page: Page): Promise<void> {
    const throttle = this._throttle ?? { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
    const cdp = await this.cdp(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", throttle);
  }

  /**
   * Scales a PNG down to fit within max pixels on its longest side and makes it a JPEG, with the browser itself.
   * A blank page of its own is used, so the app's page and its security rules are left alone.
   */
  async toJpeg(png: Buffer, max: number): Promise<{ data: string; width: number; height: number }> {
    if (this._helper === undefined || this._helper.isClosed()) {
      this._helper = await this.context.newPage();
      // A new page becomes the current one; this one is only a tool.
      const others = this.pages();
      this._current = others.at(-1);
    }
    return this._helper.evaluate(
      async ({ source, max }) => {
        const image = new Image();
        image.src = source;
        await image.decode();
        const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const drawing = canvas.getContext("2d")!;
        drawing.fillStyle = "#fff";
        drawing.fillRect(0, 0, canvas.width, canvas.height);
        drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
        return { data: canvas.toDataURL("image/jpeg", 0.8).split(",")[1], width: canvas.width, height: canvas.height };
      },
      { source: `data:image/png;base64,${png.toString("base64")}`, max },
    );
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
  }
}

let session: Session | undefined;
let starting: Promise<Session> | undefined;

/**
 * @returns The browser session, started at the first call
 */
export function browser(): Promise<Session> {
  if (session !== undefined) {
    return Promise.resolve(session);
  }
  starting ??= (async () => {
    const created = new Session();
    await created.start();
    session = created;
    return created;
  })().finally(() => (starting = undefined));
  return starting;
}

/** If the browser has been started, without starting it. */
export function runningBrowser(): Session | undefined {
  return session;
}

export async function closeBrowser(): Promise<void> {
  await session?.close();
  session = undefined;
}

export type { Session };
