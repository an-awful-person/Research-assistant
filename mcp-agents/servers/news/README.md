# research-news

MCP server with the research assistant's news and social agent. It looks for recent leads on a topic in three places
at once, keeps the ones that match the topic, mixes the kinds of source, and lets the model answer a question from the
10 newest. Each lead is labelled with what kind of source it is, so it can be weighed accordingly:

- **News**: headlines from the last week, through the GDELT DOC API (English sources only). Headlines only.
- **Discussion**: Hacker News stories from the last month (Algolia search API).
- **Social (unverified)**: recent public Mastodon posts with a matching hashtag on mastodon.social.

The answer carries source ids like `[S1]` for the leads it is based on.

## Tool

`news_agent`

| Param      | Description                                    |
|------------|------------------------------------------------|
| `topic`    | The subject to search for, in a few keywords.  |
| `question` | What you want to know about the subject.       |

## Environment

- `PERSONAL_USE_FEEDS=true` (optional): lets the model open up to 2 linked pages from the results to read more, as
  the read page agent does. Without it only the headlines and post texts are used.

No accounts or keys are needed. LLM and transport settings: see ../../README.md. Default HTTP port: 3107.

## Example prompt (VS Code chat)

> Use news_agent to find out what happened in the latest SpaceX Starship test flight, and give the dates.

## Notes and limits

- Use it for current events and leads, not established facts. News items are headlines, not the article; social posts
  are unverified. It does not search X.
- GDELT allows one request every 5 seconds; requests are queued. Results are cached per topic for 10 minutes when all
  three sources answered.
- If a source fails the others are still used, and the answer says which could not be reached.
