# MCP agents

The research assistant's agents, each as a standalone [MCP](https://modelcontextprotocol.io) server, so you can use them from other LLM environments: VS Code chat (Copilot agent mode), Claude Desktop, Cursor, LM Studio and others.

They are copies, not links: this folder has its own `package.json` and imports nothing from `../src` or `../server`, so the app and these servers can change independently.

Each server does what the agent does in the app. It searches its sources, uses its own language model (Ollama or an OpenAI-compatible API) to pick what to read, and answers from that. The answer comes back with source ids like `[S1]` and the passages behind them. The model calling the tool then writes the final answer.

| Server | Tool(s) | Port | Needs |
|---|---|---|---|
| [wikipedia](servers/wikipedia/README.md) | `wikipedia_agent` | 3101 | optional Wikimedia key |
| [arxiv](servers/arxiv/README.md) | `arxiv_agent` | 3102 | optional OpenAlex key |
| [web-search](servers/web-search/README.md) | `web_search_agent` | 3103 | `PERSONAL_USE_FEEDS=true`, SearXNG recommended |
| [reddit](servers/reddit/README.md) | `reddit_agent` | 3104 | `PERSONAL_USE_FEEDS=true` |
| [linkedin](servers/linkedin/README.md) | `linkedin_agent` | 3105 | `PERSONAL_USE_FEEDS=true` |
| [read-page](servers/read-page/README.md) | `read_page_agent` | 3106 | `PERSONAL_USE_FEEDS=true` |
| [news](servers/news/README.md) | `news_agent` | 3107 | |
| [defence-news](servers/defence-news/README.md) | `defence_news_agent` | 3108 | press feeds need `PERSONAL_USE_FEEDS=true` |
| [doctrine](servers/doctrine/README.md) | `doctrine_agent` | 3109 | |
| [geocoding](servers/geocoding/README.md) | `geocode_search`, `geocode_reverse` | 3110 | |

## Requirements

- Node.js 22.18 or newer, which runs the TypeScript sources directly. Node 24 is recommended.
- A language model:
  - Ollama (default): `ollama pull qwen3.5` and `ollama pull nomic-embed-text`. The embedding model is used to find the relevant parts of long pages.
  - Or the OpenAI API, or any service with the same API (`LLM_PROVIDER=openai`). See [.env.example](.env.example).

```sh
cd mcp-agents
npm install
```

## Use in VS Code chat

1. Copy [examples/vscode-mcp.json](examples/vscode-mcp.json) to `.vscode/mcp.json` in this repository, or merge its servers into your user `mcp.json` (*MCP: Open User Configuration*). Keep only the servers you want.
2. Open the Chat view in **Agent** mode, select **Configure Tools**, and enable the `research-*` servers. VS Code starts each one with `node .../servers/<name>/index.ts` over stdio.
3. Ask, for example: *"Use the Wikipedia agent: who directed The Matrix? Cite the sources."*

VS Code asks for the optional keys the first time; leave them empty to go without. Put other settings in the `env` block of a server, for example `"LLM_PROVIDER": "openai", "OPENAI_API_KEY": "..."`, or use `"envFile": "${workspaceFolder}/mcp-agents/.env"`.

While a tool runs, VS Code shows its progress, such as "Search wikipedia pages for: …". Warnings, such as answering from only the start of a page, go to the server's output log (*MCP: List Servers* → *Show Output*) and are also listed in the result.

If VS Code can't find `node` (common with nvm), set `"command"` to the full path, which `which node` prints.

To use the built servers instead of the sources, run `npm run build` and point `args` at `mcp-agents/dist/<name>/index.mjs`. The built folder runs on its own, so you can also copy it elsewhere.

### Other clients

Any MCP client that can start a stdio server works the same way: command `node`, argument `/path/to/mcp-agents/servers/<name>/index.ts` (or `dist/<name>/index.mjs`), and environment variables for the settings. For clients that connect by URL, see HTTP below.

## Settings

All settings are environment variables, with the same names as the app's `.env`. [.env.example](.env.example) describes each one. The main ones:

| Variable | Default | |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | or `openai` |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL`, `OPENAI_EMBEDDING_MODEL` | | as in the app |
| `LLM_CHAT_MODEL`, `LLM_EMBEDDING_MODEL`, `LLM_TEMPERATURE` | `qwen3.5:latest`, `nomic-embed-text:latest`, `0.7` | for all servers, or per server in its own `env` |
| `PERSONAL_USE_FEEDS` | `false` | must be `true` for web-search, reddit, linkedin, read-page and the defence-news press feeds |
| `SEARXNG_URL` | | web-search, reddit, linkedin |
| `WIKIPEDIA_CLIENT_ID`, `WIKIPEDIA_CLIENT_SECRET`, `OPENALEX_API_KEY` | | optional keys |
| `MCP_TRANSPORT`, `MCP_HOST`, `MCP_PORT`, `MCP_AUTH_TOKEN`, `MCP_ALLOWED_ORIGINS` | `stdio`, `127.0.0.1`, per server | see HTTP |

## HTTP (Streamable HTTP)

```sh
npm start -- wikipedia --http                         # http://127.0.0.1:3101/mcp
MCP_AUTH_TOKEN=change-me npm start -- wikipedia --http
```

- The servers are stateless, and each request is handled on its own. `GET /health` answers for monitoring.
- They listen on `127.0.0.1` unless `MCP_HOST` says otherwise. Set `MCP_AUTH_TOKEN` before opening one up: clients then have to send `Authorization: Bearer <token>`.
- Requests from browser pages are only accepted from localhost origins or those in `MCP_ALLOWED_ORIGINS`.

In VS Code, use [examples/vscode-mcp.http.json](examples/vscode-mcp.http.json) for servers that run over HTTP, for example in Docker.

## Build

```sh
npm run build                              # pick the servers in a list
npm run build -- --all                     # all of them, without asking
npm run build -- --only wikipedia,arxiv    # these, without asking
npm run build -- --all --docker            # and a Docker image per server
```

Each server is bundled into one file, `dist/<name>/index.mjs`, which needs nothing but Node. The exception is doctrine, which also gets its own `node_modules` with `pdfjs-dist` to read PDFs.

## Docker

There is one image per server, `mcp-agents/<name>`, built from the [Dockerfile](Dockerfile) with `--build-arg SERVER=<name>`. [docker-compose.yml](docker-compose.yml) has a service per server, so you start only the ones you want, by profile:

```sh
cp .env.example .env                                   # optional
docker compose --profile wikipedia --profile arxiv up -d
docker compose --profile all up -d                     # everything, with SearXNG
```

Like the app, the containers use the host's network, so they reach Ollama on `127.0.0.1`. The SearXNG service uses port 8890, the same as the app's, so run only one of the two, or set `SEARXNG_PORT`.

## Smoke test

```sh
npm run smoke                              # start every server and list its tools
npm run smoke -- --call                    # and make one real call each (takes a few minutes)
npm run smoke -- --only arxiv --call --http
npm run smoke -- --dist                    # the built servers
```

`npx @modelcontextprotocol/inspector node servers/wikipedia/index.ts` opens the MCP Inspector to try a server by hand.

## Layout

```
shared/            what all servers use: MCP server (serve.ts), LLM client, RAG, evidence, HTML, progress, result format
shared/research/   copies of the app's server code: the providers, the page reader, the fetcher with its list of allowed sites
servers/<name>/    one server per agent: index.ts (the MCP tools), agent.ts (the agent's logic), prompts.ts
scripts/           build, smoke test, run
```

Every outgoing request goes through `shared/research/fetcher.ts`, which only reaches the sites on its list. The one exception is read-page, which reads any public page, after the same checks as in the app: no local or private addresses, and the site's robots.txt is respected.

## Differences from the app

- The model calling the tool writes the final answer. Each tool returns its findings with source ids and supporting passages, but the app's check of the final answer against its sources isn't done.
- Keys come from environment variables only. There is no settings screen.
- Wikipedia also works without a key, with Wikimedia's lower anonymous rate limit.
- read-page opens any public page. In the app, it only opens pages from an earlier search.
- The model and temperature are set per server, not per agent in a settings screen.
- The document agent and the mediator's own agents are not included.
