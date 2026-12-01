# research-web-search

Searches the internet and answers a question from what it finds. Port of the app's web search agent (`src/assistant/agents/tools/webSearch/`).

How it works:
1. It asks SearXNG and DuckDuckGo at once and blends their results; either may fail. The same query within 10 minutes reuses the results.
2. The model reads the titles and short descriptions of up to 10 pages (60 words each) and answers from them.
3. When a description looks valuable but isn't enough, the model may open up to 2 of the pages it found (only those), as the read page server does.
4. The results the answer draws on get source ids like `[S1]`, with the passages. Quotes are checked against the results; when the model didn't copy them exactly, the best-matching sentences are used instead.

## Tool

`web_search_agent`

| Parameter | Type | |
|---|---|---|
| `query` | string | What to search for, in a few keywords |
| `question` | string | What you want to know |

## Settings

| Variable | |
|---|---|
| `PERSONAL_USE_FEEDS` | **Required:** `true`. Search engines only allow personal use, so without it every call returns a refusal. |
| `SEARXNG_URL` | Address of a SearXNG with the JSON format enabled, like `http://127.0.0.1:8890`. Without it only DuckDuckGo is searched, which gives fewer results and may block automated searches. |

LLM and transport settings: see [../../README.md](../../README.md). The default HTTP port is 3103.

## Example (VS Code chat)

> Search the web for when Node.js 24 was released and which features it added. Cite the sources.

## Limits

- Mostly based on search descriptions, which can be outdated or wrong; the answer says so.
- At most 2 pages are opened per call, and never Reddit or LinkedIn pages, local addresses or pages that robots.txt disallows.
- Without the embedding model, an opened page is read from its first 800 words only.
