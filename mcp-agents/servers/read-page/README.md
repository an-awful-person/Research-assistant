# research-read-page

Opens one public web page and answers a question from its text. Port of the app's read page agent (`src/assistant/agents/tools/readPage/`); the web search, Reddit and LinkedIn servers use the same code to open pages.

How it works:
1. It downloads the page (HTML or plain text only, at most 2 MB) and turns it into text. Nothing on the page runs.
2. It finds the 4 passages most relevant to the question with embeddings, and the model answers from those.
3. The page gets a source id like `[S1]`, with the passages the answer is based on.

Unlike the app, it opens any public `http(s)` link, not only links from an earlier search. These checks stay:
- only public internet addresses, checked again at every redirect and at connect time; no logins in the link, no non-standard ports;
- robots.txt is respected;
- Reddit and LinkedIn are never opened.

## Tool

`read_page_agent`

| Parameter | Type | |
|---|---|---|
| `url` | string | The exact link of a public web page |
| `question` | string | What you want to know from this page |

## Settings

| Variable | |
|---|---|
| `PERSONAL_USE_FEEDS` | **Required:** `true`. Reading other people's sites is for personal use only, so without it every call returns a refusal. |

LLM and transport settings: see [../../README.md](../../README.md). The default HTTP port is 3106.

## Example (VS Code chat)

> Read https://nodejs.org/en/about and tell me what Node.js is, with the passage you used.

## Limits

- No PDFs or other files, and no pages that need scripts to show their text.
- Very long pages are cut off; the answer says when only the first part was read.
- Without the embedding model, it answers from the first 800 words and says so in a warning.
