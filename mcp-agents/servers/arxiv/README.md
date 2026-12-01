# research-arxiv

MCP server with the research assistant's arXiv agent. It finds papers through OpenAlex (arXiv works only), lets the
model pick up to 2 relevant ones, reads their full text from arXiv's HTML version (falling back to the abstract), finds
the passages that match the question with embeddings, and answers from those passages. Every answer carries a source id
like `[S1]` with the passages it is based on.

## Tool

`arxiv_agent`

| Param      | Description                                                                                      |
|------------|--------------------------------------------------------------------------------------------------|
| `topic`    | The subject to search papers for, in a few keywords. If the user names a paper, its exact title.  |
| `question` | The question the papers should answer.                                                            |

## Environment

- `OPENALEX_API_KEY` (optional): a free key from https://openalex.org/settings/api. Without it OpenAlex is called
  without a key, which has a lower daily limit.

LLM and transport settings: see ../../README.md. Default HTTP port: 3102.

## Example prompt (VS Code chat)

> Use arxiv_agent to find out what problem retrieval augmented generation solves, and cite the papers.

## Notes and limits

- Each question costs one or two OpenAlex searches (relevance, plus most-cited unless the named paper was found).
  Results are cached per topic while the server runs. When the daily limit is reached the tool says so and when it
  resets.
- arXiv is called at most once every 3 seconds, as its terms ask. Papers without an HTML version are answered from the
  abstract only.
- Reading full text needs the embedding model; without it the answer is based on the abstract and a warning is added.
