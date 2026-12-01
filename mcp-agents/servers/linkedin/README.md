# research-linkedin

Finds public LinkedIn posts, articles and events about a topic and answers a question from them: innovations, new products, company announcements and industry events. Port of the app's LinkedIn agent (`src/assistant/agents/tools/linkedin/`).

How it works:
1. LinkedIn has no public search and doesn't allow scraping, so it searches `<topic> site:linkedin.com` with SearXNG and DuckDuckGo. LinkedIn itself is never contacted. Profiles, company pages and jobs are left out. The same topic within 10 minutes reuses the results.
2. The model reads the titles and short excerpts (60 words each) of up to 10 results and answers from them.
3. If an excerpt mentions a link to another site, the model may open up to 2 such links. LinkedIn pages themselves are never opened.
4. The posts the answer draws on get source ids like `[S1]`, with the passages.

## Tool

`linkedin_agent`

| Parameter | Type | |
|---|---|---|
| `topic` | string | The subject to search for, in a few keywords |
| `question` | string | What you want to know about the subject |

## Settings

| Variable | |
|---|---|
| `PERSONAL_USE_FEEDS` | **Required:** `true`. Search engines only allow personal use, and LinkedIn's terms may limit reusing its content, so without it every call returns a refusal. |
| `SEARXNG_URL` | Address of a SearXNG with the JSON format enabled, like `http://127.0.0.1:8890`. Without it only DuckDuckGo is searched, which finds few posts. |

LLM and transport settings: see [../../README.md](../../README.md). The default HTTP port is 3105.

## Example (VS Code chat)

> Use the LinkedIn agent to find what companies have announced about solid state batteries recently, and who claims what.

## Limits

- Posts are unverified and often marketing: the answer reports who claims what, not facts.
- Only what search engines show: results are patchy, and dates are often missing.
