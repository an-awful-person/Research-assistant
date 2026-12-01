# research-reddit

Finds Reddit discussions about a topic and answers a question from them, for the experience and opinions of practitioners and communities. Port of the app's Reddit agent (`src/assistant/agents/tools/reddit/`).

How it works:
1. Reddit no longer allows searching without approved access, so it searches `<topic> site:reddit.com` with SearXNG and DuckDuckGo. Reddit itself is never contacted. The same topic within 10 minutes reuses the results.
2. The model reads the titles and up to 3 short excerpts (60 words each) of up to 10 threads and answers from them.
3. If an excerpt mentions a link to another site, the model may open up to 2 such links. Reddit threads themselves are never opened.
4. The threads the answer draws on get source ids like `[S1]`, with the passages.

## Tool

`reddit_agent`

| Parameter | Type | |
|---|---|---|
| `topic` | string | The subject to search for, in a few keywords |
| `question` | string | What you want to know about the subject |

## Settings

| Variable | |
|---|---|
| `PERSONAL_USE_FEEDS` | **Required:** `true`. Search engines only allow personal use, so without it every call returns a refusal. |
| `SEARXNG_URL` | Address of a SearXNG with the JSON format enabled, like `http://127.0.0.1:8890`. Without it only DuckDuckGo is searched, which finds few threads. |

LLM and transport settings: see [../../README.md](../../README.md). The default HTTP port is 3104.

## Example (VS Code chat)

> Ask the Reddit agent what people recommend for a first mechanical keyboard, and tell me which subreddits said so.

## Limits

- Anonymous posts: unverified opinions, for leads and not for facts. The answer says so.
- Only what search engines show of a thread: whole threads and comments are not read.
- Results depend on how well the search engines index Reddit, and can be patchy.
