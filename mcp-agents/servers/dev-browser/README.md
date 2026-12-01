# dev-browser

A browser for debugging the web app you're developing, from VS Code chat or any other MCP client. The model can:
- start your dev server and read its output
- open the app, read it and look at it in screenshots
- see the console with stack traces mapped to your source files
- inspect requests, the DOM and CSS
- check mobile and dark mode, compare before and after
- audit accessibility and performance

Everything runs on your computer. There is no language model in this server, and nothing is sent anywhere. By default the browser only opens `localhost` and blocks requests that pages make to other hosts.

## Requirements

- **An installed Chrome, Chromium or Edge.** Nothing is downloaded: the server uses `playwright-core`, which comes without browsers. The usual install locations are found automatically. Otherwise, set `BROWSER_PATH` to the executable (for example `/usr/bin/chromium` or `C:\Program Files\Google\Chrome\Application\chrome.exe`), or `BROWSER_CHANNEL` to `chrome` or `msedge`.
- **To look at screenshots, a model that can see images.** In VS Code, the model must be configured with vision support, for a local model too, and tool results with images are then passed to it.

## Tools

Turn on groups with `DEV_BROWSER_TOOLS` (separated by commas, default `core`, or `all`). Fewer tools make it easier for a model, local ones especially, to pick the right one.

| Group | Tools |
|---|---|
| `core` | `browser_open`, `browser_snapshot` (accessibility tree with refs like `e12`), `browser_screenshot`, `browser_console`, `browser_click`, `browser_type`, `browser_select`, `browser_press`, `browser_hover`, `browser_wait`, `browser_reload`, `browser_tabs` |
| `devserver` | `dev_server_list`, `dev_server_start`, `dev_server_stop`, `dev_server_restart`, `dev_server_logs` |
| `network` | `network_requests`, `network_request` (headers and bodies), `network_throttle` (slow3g, fast3g, offline), `network_mock`, `network_mock_clear` |
| `dom` | `dom_query`, `dom_styles` (computed styles and the CSS rules that set them, with file and line), `page_evaluate`, `storage` (cookies, localStorage, sessionStorage) |
| `visual` | `viewport_set` (mobile, tablet, laptop or desktop, dark mode, reduced motion), `visual_baseline`, `visual_compare` (diff image in red) |
| `audit` | `audit_accessibility` (axe-core), `audit_performance` (Web Vitals and Chrome metrics), `audit_lighthouse` (optional) |

Elements are found by a ref from `browser_snapshot` (like `e12`) or by a Playwright selector (`#save`, `text=Log in`, `role=button[name="Save"]`).

Console messages, uncaught errors and stack traces are mapped to your source files through the scripts' source maps, for example `http://localhost:5173/src/App.tsx:40:11 → src/App.tsx:12:5`. This works with Vite, webpack and other dev servers that serve source maps.

## Dev servers

The model can only start commands you configure. It can't run anything else. Configure them in one of these ways:

```jsonc
// DEV_SERVERS (JSON in the environment), or the same JSON in .dev-browser/servers.json
{
  "app": { "command": "npm run dev", "cwd": "/path/to/project", "url": "http://localhost:5173", "readyPattern": "ready in" },
  "api": { "command": "npm run server", "cwd": "/path/to/project", "url": "http://localhost:3001/health", "env": { "PORT": "3001" } }
}
```

For a single server, you can instead set `DEV_SERVER_COMMAND`, `DEV_SERVER_CWD`, `DEV_SERVER_URL` and `DEV_SERVER_READY`.

- `dev_server_start` waits until the `url` answers or `readyPattern` appears in the output, up to `readyTimeout` seconds (default 90).
- Output is kept for `dev_server_logs`.
- Servers started here are stopped when the MCP server stops.

If the app is already running, for example started by you, the model can still open and debug it, but it can't read that server's output.

## Settings

| Variable | Default | |
|---|---|---|
| `DEV_BROWSER_TOOLS` | `core` | the tool groups, or `all` |
| `BROWSER_PATH`, `BROWSER_CHANNEL` | found automatically | which browser |
| `BROWSER_HEADED` | `false` | `true` shows the window, so you can watch |
| `DEV_BROWSER_ALLOWED_HOSTS` | | other hosts it may open, like `192.168.1.20:8080,myapp.test,.internal` |
| `DEV_BROWSER_BLOCK_EXTERNAL` | `true` | `false` lets pages load from other hosts, like fonts from a CDN (they still can't be opened as pages) |
| `DEV_BROWSER_DIR` | `.dev-browser` in the workspace | screenshots, baselines, diffs, the browser profile (keeps you logged in), `servers.json` |
| `DEV_BROWSER_MAX_IMAGE` | `1280` | longest side of images sent to the model, in pixels; the saved PNG keeps the full size |
| `DEV_SERVERS`, `DEV_SERVER_*` | | see above |

`.dev-browser/` gets its own `.gitignore`, so its files stay out of git.

Transport settings: see [../../README.md](../../README.md). The default HTTP port is 3111. There's no Docker image, because it drives the browser and dev servers on your own computer.

## Example (VS Code chat)

> Start the dev server, open http://localhost:5173, and tell me why the settings page shows an empty list. Check the console, the failed requests and the server output, and take a screenshot.

## Limits

- Chromium-based browsers only: Chrome, Chromium and Edge.
- One browser per server process, shared by all calls. Its tabs are listed by `browser_tabs`.
- If two copies of this server use the same `.dev-browser/profile`, the second one gets a temporary profile, without the saved login.
- Lighthouse is an optional dependency, about 180 MB. Leave it out with `npm install --omit=optional`; then `audit_lighthouse` says it isn't installed.
