/**
 * The smoke test's checks for the dev-browser server, against the fixture app in scripts/fixtures/dev-app.
 * Needs no language model: only a Chrome, Chromium or Edge on this computer.
 */

function text(result) {
  return (result.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

/**
 * @param client A connected MCP client
 * @param call (tool, args) => result, which also reports progress
 * @returns The number of failed checks
 */
export async function run(client, call) {
  let failures = 0;
  const check = async (description, tool, args, test) => {
    try {
      const result = await call(tool, args);
      const output = text(result);
      const problem = result.isError ? output : test(output, result);
      if (problem === true || problem === undefined) {
        console.log(`  ✓ ${description}`);
      } else {
        failures++;
        console.log(`  ✗ ${description}: ${problem === false ? "unexpected result" : problem}`);
        console.log(output.split("\n").slice(0, 12).map((line) => `      | ${line}`).join("\n"));
      }
      return result;
    } catch (error) {
      failures++;
      console.log(`  ✗ ${description}: ${error instanceof Error ? error.message : error}`);
      return undefined;
    }
  };

  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name);
  console.log(`  ${names.length} tools: ${names.join(", ")}`);

  await check("dev server starts and is ready", "dev_server_start", {}, (out) => /is running/.test(out) || out);
  await check("open shows the console error and the failed API call", "browser_open", { url: "http://localhost:4599/" }, (out) =>
    (/500/.test(out) && /api\/broken/.test(out)) || "no 500 for /api/broken in the result");
  await call("browser_wait", { ms: 300 });
  await check("console maps the uncaught error to src/app.ts", "browser_console", { level: "problems" }, (out) =>
    (/Boom from the fixture/.test(out) && /src\/app\.ts:4:/.test(out)) || "no mapped src/app.ts:4 in the stack");
  await check("snapshot gives refs", "browser_snapshot", {}, (out) => (/\[ref=e\d+\]/.test(out) && /Click me/.test(out)) || "no refs");
  await check("screenshot returns an image and a file", "browser_screenshot", {}, (out, result) =>
    (result.content.some((part) => part.type === "image") && /saved at: .+\.png/.test(out)) || "no image");
  await check("visual baseline saved", "visual_baseline", { name: "page" }, (out) => /saved/.test(out) || out);
  await check("click by role selector changes the page", "browser_click", { target: 'role=button[name="Click me"]' }, () => true);
  await check("status text changed", "dom_query", { target: "#status" }, (out) => /Clicked!/.test(out) || "status not changed");
  await check("visual compare sees the change", "visual_compare", { name: "page" }, (out, result) =>
    (/differ/.test(out) && result.content.some((part) => part.type === "image")) || "no difference found");
  await check("computed styles and the rule behind them", "dom_styles", { target: "#status", properties: ["background-color"] }, (out) =>
    (/\.clicked #status/.test(out) && /style\.css/.test(out)) || "rule not found");
  await check("failed requests: the 500 and the blocked external host", "network_requests", { failedOnly: true }, (out) =>
    (/api\/broken → 500/.test(out) && /example\.com.*blocked/.test(out)) || "missing 500 or blocked request");
  const list = await call("network_requests", { filter: "/api/broken" });
  const id = Number(/\[(\d+)\]/.exec(text(list))?.[1]);
  await check("request details include the response body", "network_request", { id }, (out) => /database connection refused/.test(out) || "no body");
  await check("accessibility audit finds the image without alt", "audit_accessibility", {}, (out) => /image-alt/.test(out) || "no image-alt");
  await check("performance metrics", "audit_performance", {}, (out) => /LCP/.test(out) && /DOM nodes/.test(out) || "no metrics");
  await check("mobile and dark mode", "viewport_set", { preset: "mobile", colorScheme: "dark" }, (out) => (/Screen 390×844/.test(out) && /dark/.test(out) && /meta name="viewport"/.test(out)) || out);
  await check("page_evaluate", "page_evaluate", { expression: "document.title" }, (out) => /Fixture app/.test(out) || out);
  await check("mock a response", "network_mock", { urlPattern: "*/api/broken*", status: 200, body: '{"ok":true}' }, () => true);
  await call("browser_reload", {});
  await check("mocked request answers 200", "network_requests", { filter: "/api/broken", limit: 1 }, (out) => /200.*mocked/.test(out) || out);
  await call("network_mock_clear", {});
  await call("viewport_set", { preset: "laptop", colorScheme: "light" });
  await check("lighthouse scores (if installed)", "audit_lighthouse", { url: "http://localhost:4599/", categories: ["accessibility", "best-practices"] }, (out) =>
    /not installed/.test(out) || (/Accessibility\*\*: \d+/.test(out) || "no scores"));
  await check("other hosts are refused", "browser_open", { url: "https://example.com/" }, (out) => /not on this computer/.test(out) || "was not refused");
  await check("dev server output has the server-side error", "dev_server_logs", { grep: "database" }, (out) => /database connection refused/.test(out) || "not in the logs");
  await check("dev server stops", "dev_server_stop", {}, (out) => /stopped/.test(out) || out);
  return failures;
}
