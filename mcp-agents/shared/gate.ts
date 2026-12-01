/**
 * Some sources only allow personal use: web search engines, Reddit and LinkedIn search, and opening any page.
 * As in the research assistant, the servers that read them only do so when PERSONAL_USE_FEEDS=true is set.
 */

export function allowsPersonalUse(): boolean {
  return (process.env.PERSONAL_USE_FEEDS ?? "").trim().toLowerCase() === "true";
}

/**
 * @param what What the tool does, like "Web search"
 * @returns Why the tool refuses, or undefined if it may run
 */
export function personalUseRefusal(what: string): string | undefined {
  return allowsPersonalUse()
    ? undefined
    : `${what} reads sites whose terms only allow personal use, so it is turned off. ` +
      "Tell the user. If this server runs only for them, they can turn it on by setting PERSONAL_USE_FEEDS=true in the server's environment (for example the env block of its mcp.json entry).";
}
