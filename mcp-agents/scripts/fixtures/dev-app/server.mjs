#!/usr/bin/env node
/**
 * A tiny web app with known problems, for testing the dev-browser server without a real project:
 * console messages, an uncaught error in a script with a source map, an API that answers 500, a request to another
 * host, a button that changes the page, an image without alt text, and a dark-mode style.
 *
 *   node scripts/fixtures/dev-app/server.mjs        (FIXTURE_PORT, default 4599)
 */
import { createServer } from "node:http";
import { SourceMapGenerator } from "source-map-js";

const PORT = Number(process.env.FIXTURE_PORT ?? 4599);

// The "source file" of the app. The served script is the same with one line added at the top, and its source map says
// so, which lets the test check that stack traces are mapped back to src/app.ts.
const SOURCE = `console.log("fixture app started");
console.warn("this feature is deprecated");
function explode() {
  throw new Error("Boom from the fixture");
}
document.querySelector("#go").addEventListener("click", () => {
  document.querySelector("#status").textContent = "Clicked!";
  document.body.classList.add("clicked");
});
fetch("/api/broken").then((response) => console.error("API answered", response.status));
fetch("https://example.com/tracker.js").catch(() => console.error("external request failed"));
setTimeout(explode, 50);
`;

function script() {
  const map = new SourceMapGenerator({ file: "app.js" });
  map.setSourceContent("src/app.ts", SOURCE);
  SOURCE.split("\n").forEach((line, index) => {
    for (let column = 0; column <= line.length; column += 1) {
      map.addMapping({ source: "src/app.ts", original: { line: index + 1, column }, generated: { line: index + 2, column } });
    }
  });
  const inline = Buffer.from(map.toString()).toString("base64");
  return `"use strict"; // built by the fixture\n${SOURCE}//# sourceMappingURL=data:application/json;base64,${inline}\n`;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Fixture app</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <h1>Fixture app</h1>
  <p id="status">Not clicked</p>
  <button id="go">Click me</button>
  <img src="/pixel.svg" width="40" height="40">
  <script src="/app.js"></script>
</body>
</html>`;

const STYLE = `body { font-family: sans-serif; margin: 2rem; background: #fff; color: #111; }
#status { font-size: 1.5rem; padding: 1rem; border: 2px solid #ccc; }
.clicked #status { color: #fff; background: #c00; border-color: #900; }
@media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } }
`;

const PIXEL = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#08f"/></svg>`;

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  console.log(`${request.method} ${path}`);
  const send = (status, type, body) => {
    response.writeHead(status, { "Content-Type": type });
    response.end(body);
  };
  if (path === "/") {
    send(200, "text/html; charset=utf-8", PAGE);
  } else if (path === "/app.js") {
    send(200, "text/javascript; charset=utf-8", script());
  } else if (path === "/style.css") {
    send(200, "text/css; charset=utf-8", STYLE);
  } else if (path === "/pixel.svg") {
    send(200, "image/svg+xml", PIXEL);
  } else if (path === "/api/broken") {
    console.error("Error: database connection refused (this is the fixture's server-side error)");
    send(500, "application/json", JSON.stringify({ error: "database connection refused" }));
  } else {
    send(404, "text/plain", "not found");
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`fixture ready on http://localhost:${PORT}`));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
