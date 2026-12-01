# research-wikipedia

Answers questions from English Wikipedia. Port of the app's Wikipedia agent (`src/assistant/agents/tools/wikipedia/`).

How it works:
1. It searches Wikipedia for the topic and takes the first 10 results.
2. It picks up to 2 relevant pages: with the model, or directly when one has the topic's exact title.
3. It reads each page without references and navigation, finds the passages most relevant to the question with embeddings, and answers from those.
4. Every answer gets a source id like `[S1]`, with the passages it is based on. The model's quotes are checked against the page; when they don't match, the best-matching sentences are used instead.

## Tool

`wikipedia_agent`

| Parameter | Type | |
|---|---|---|
| `topic` | string | What to search Wikipedia for |
| `question` | string | What the pages should answer; the clearer, the better the pages and passages it picks |

## Settings

| Variable | |
|---|---|
| `WIKIPEDIA_CLIENT_ID`, `WIKIPEDIA_CLIENT_SECRET` | Optional. A Wikimedia OAuth 2.0 app with the *Client credentials* grant ([register one](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration/propose/oauth2)) gives a higher rate limit. Without them, Wikipedia is searched anonymously. |

LLM and transport settings: see [../../README.md](../../README.md). The default HTTP port is 3101.

## Example (VS Code chat)

> Use the Wikipedia agent to find out who directed The Matrix and in what year it was released. Cite the sources.

## Limits

- English Wikipedia only.
- At most 2 pages per call, with 6 passages from each.
- Without the embedding model, it answers from the first 1200 words of a page and says so in a warning.
