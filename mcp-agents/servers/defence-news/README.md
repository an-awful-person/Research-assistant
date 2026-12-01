# research-defence-news

MCP server with the research assistant's defence news agent. It reads the recent articles of official government and
defence press feeds, keeps the ones that match the topic, takes turns between sources so one busy feed doesn't push out
the others, and lets the model answer a question from the 10 newest. Official statements and press reporting are
labelled and kept apart. The answer carries source ids like `[S1]`.

Feeds:

- **Official** (always): US Department of War (war.gov), UK Ministry of Defence (GOV.UK), Dutch Ministry of Defence
  (defensie.nl).
- **Press** (only with `PERSONAL_USE_FEEDS=true`): Defense News, Defense One. Their terms only allow personal use.

## Tool

`defence_news_agent`

| Param      | Description                                                  |
|------------|--------------------------------------------------------------|
| `topic`    | The subject to search for, in a few keywords (max 200 chars). |
| `question` | What you want to know about the subject.                     |

## Environment

- `PERSONAL_USE_FEEDS=true` (optional): also reads the press feeds, and lets the model open up to 2 linked articles
  to read more. Only set it when the server runs for you alone.

LLM and transport settings: see ../../README.md. Default HTTP port: 3108.

## Example prompt (VS Code chat)

> Use defence_news_agent to find what has recently been announced about drone procurement, and keep official and press
> sources apart.

## Notes and limits

- The feeds only hold their most recent articles (often a few weeks), so older news is not found.
- Feeds are cached for 15 minutes. A feed that fails is skipped and named in the answer.
- Official sources give one government's view; the answer names each source and date.
- For doctrine publications use the doctrine server.
