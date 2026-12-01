# research-doctrine

MCP server with the research assistant's military doctrine agent. It searches publicly released doctrine and defence
policy documents at GOV.UK (UK and NATO publications), the Internet Archive (public uploads) and overheid.nl (Dutch
official publications), with Crossref for further reading. It picks up to 2 documents (or the one named by its
designation, like AJP-01 or JDP 0-01), reads the newest readable edition, finds the matching passages with embeddings
and answers from them, with page links and source ids like `[S1]`.

## Tool

`doctrine_agent`

| Param      | Description                                                                                        |
|------------|----------------------------------------------------------------------------------------------------|
| `topic`    | The subject in a few keywords. If the user names a document, its number or exact title (FM 3-0).   |
| `question` | The question the documents should answer.                                                          |

## Environment

No keys are needed. LLM and transport settings: see ../../README.md. Default HTTP port: 3109.

## Example prompt (VS Code chat)

> Use doctrine_agent: what does JDP 0-01 UK Defence Doctrine say about the principles of war?

## Notes and limits

- Each answer says the document's date, whether it is an official or uploaded copy, and its distribution statement.
  Internet Archive copies are public uploads; check them against the official version.
- Documents whose text carries a restricted marking (FOUO, NATO RESTRICTED, distribution B-F, ...) are never read or
  returned; they are listed as skipped. This automatic check can miss a marking.
- Searches and document texts are cached in memory for 6 hours. PDFs can be large, so reading one can take a while.
- The embedding model is required: without it no passages can be found and the call fails.
