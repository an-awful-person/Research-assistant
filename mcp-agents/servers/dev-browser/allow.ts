/**
 * Which hosts the browser may open: this computer by default, plus what DEV_BROWSER_ALLOWED_HOSTS lists.
 * It is a tool for debugging the apps you develop, not for browsing.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

function extraHosts(): string[] {
  return (process.env.DEV_BROWSER_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== "");
}

/**
 * @param url Any URL
 * @returns If the browser may load it. Pages without a host, like about:blank, data: and blob:, are always allowed.
 */
export function isAllowedUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (["about:", "data:", "blob:", "chrome-error:"].includes(parsed.protocol)) {
    return true;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) {
    return true;
  }
  // An entry can be a host ("myapp.test"), a host with port ("192.168.1.20:8080") or a suffix (".internal").
  return extraHosts().some((entry) =>
    entry.startsWith(".") ? host.endsWith(entry) : entry === host || entry === parsed.host.toLowerCase(),
  );
}

export function refusal(url: string): string {
  return `${url} is not on this computer, so it can't be opened. The dev browser only opens localhost by default. ` +
    "To allow other hosts (like a test server on your network), add them to DEV_BROWSER_ALLOWED_HOSTS, separated by commas.";
}

/** If requests that pages make to other hosts are blocked, which suits a computer that may not reach the internet. */
export function blocksExternalRequests(): boolean {
  return (process.env.DEV_BROWSER_BLOCK_EXTERNAL ?? "true").trim().toLowerCase() !== "false";
}
