# research-geocoding

MCP server with the research assistant's two Nominatim agents: place search and reverse geocoding, using the public
OpenStreetMap Nominatim API. Results give the name, display name, latitude/longitude, type, address and an
OpenStreetMap link, with a source id like `[S1]`. The map of the research assistant is not part of it.

## Tools

`geocode_search`: finds the coordinate of a place name. When Nominatim returns several places, the model picks the
one most likely meant (or none).

| Param    | Description                                                                                      |
|----------|--------------------------------------------------------------------------------------------------|
| `search` | The term you are looking for, like `London` or `Eiffel Tower, Paris`.                            |
| `about`  | Optional: what the place is wanted for, to pick between places with the same name.               |

`geocode_reverse`: finds the place and address at a coordinate. No model is used.

| Param        | Description                                              |
|--------------|----------------------------------------------------------|
| `coordinate` | `[latitude, longitude]`, like `[52.3451141, 4.8409387]`. |

## Environment

No keys. LLM and transport settings: see ../../README.md (only `geocode_search` uses the model). Default HTTP port:
3110.

## Example prompt (VS Code chat)

> Use geocode_search to find the coordinates of Springfield, the capital of Illinois, then geocode_reverse to check
> which county 39.80, -89.65 is in.

## Notes and limits

- Nominatim's usage policy: at most 1 request per second (requests are queued per host) and an identifying
  User-Agent, which is sent. Don't use it for bulk geocoding.
- Coordinates are rounded to 4 decimals (about 10 m) for reverse geocoding. Polygons are not returned.
- Data © OpenStreetMap contributors, ODbL.
