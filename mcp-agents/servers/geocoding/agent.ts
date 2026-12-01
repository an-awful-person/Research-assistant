/**
 * Place search and reverse geocoding with OpenStreetMap Nominatim.
 * Ported from the research assistant's src/assistant/agents/tools/nominatim.search.agent.tsx,
 * nominatim.reverseGeocoding.agent.tsx and src/assistant/services/nominatim.service.ts, without the map.
 *
 * Nominatim's usage policy asks for at most 1 request per second and an identifying User-Agent: the fetcher queues
 * requests per host at 1 per second and sends its own User-Agent.
 */
import z from "zod";
import { message, type AgentResult } from "../../shared/format.ts";
import { jsonCall, type LlmMessage } from "../../shared/llm.ts";
import type { ToolContext } from "../../shared/progress.ts";
import { fetchJson } from "../../shared/research/fetcher.ts";

type NominatimAddress = Record<string, string>;

/** The fields of a Nominatim JSON result that are used. */
type NominatimPlace = {
  place_id?: number;
  licence?: string;
  osm_type?: string;
  osm_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  addresstype?: string;
  class?: string;
  type?: string;
  importance?: number;
  address?: NominatimAddress;
  extratags?: Record<string, string>;
  error?: string;
};

/** Only crucial information, to save tokens and improve focus. */
type SimplifiedPlace = Pick<NominatimPlace, "display_name" | "place_id" | "address" | "addresstype" | "extratags" | "lat" | "lon">;

const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const OSM_URL = "https://www.openstreetmap.org/";
const MAX_ATTEMPTS = 5;

const PLACE_ID_JSON_SCHEMA = z.toJSONSchema(z.object({ place_id: z.number() }));

const EVALUATE_INSTRUCTION =
  "Your job is to estimate which search Nominatim geolocation result is the most likely meant based on the context. Respond the place_id. If none of the results seems a likely candidate respond 0.";

/**
 * Searches for a place by name, and lets the model pick the result that is most likely meant.
 * @param search The name to look for, like "London"
 * @param about What the place is wanted for, which in the research assistant was the whole conversation
 */
export async function geocodeSearch(search: string, about: string | undefined, context: ToolContext): Promise<AgentResult> {
  context.status(`Nominatim search for '${search}'`);
  const params = new URLSearchParams({ q: search, format: "json", addressdetails: "1", extratags: "1" });
  const results = await fetchJson<NominatimPlace[]>(`${SEARCH_URL}?${params.toString()}`);
  if (!Array.isArray(results) || results.length === 0) {
    return message(`Nominatim found no places for: ${search}`);
  }

  const simplified: SimplifiedPlace[] = results.map((result) => ({
    display_name: result.display_name,
    place_id: result.place_id,
    address: result.address,
    addresstype: result.addresstype,
    extratags: result.extratags,
    lat: result.lat,
    lon: result.lon,
  }));

  context.status("Evaluating Nominatim results");
  const messages: LlmMessage[] = [
    {
      role: "user",
      content: `Find the location: ${search}${about === undefined || about.trim() === "" ? "" : `\n\nWhat it is about: ${about}`}`,
    },
    { role: "assistant", content: JSON.stringify(simplified) },
    { role: "user", content: EVALUATE_INSTRUCTION },
  ];

  for (let attempt = 0; attempt <= MAX_ATTEMPTS; attempt++) {
    const result = await jsonCall<{ place_id: number }>(messages, PLACE_ID_JSON_SCHEMA);
    if (Number(result.place_id) === 0) {
      return message(`Could not find a suited match for ${search}`, { candidates: simplified.map((place) => place.display_name) });
    }

    const found = results.find((place) => place.place_id === Number(result.place_id));
    if (found !== undefined) {
      context.status(`Found the location ${search}`);
      return placeResult(`Place: ${search}`, found, context);
    }

    messages.push(
      { role: "assistant", content: JSON.stringify(result) },
      {
        role: "user",
        content: `Could not find a place with the id ${result.place_id} as its place_id. Are you sure you have the correct id? Please try again.`,
      },
    );
    context.status(`Evaluating Nominatim results (attempt ${attempt + 1})`);
  }
  return message(`Failed to evaluate a correct match for ${search}.`, { candidates: simplified.map((place) => place.display_name) });
}

/**
 * Looks up the address of a coordinate.
 * @param coordinate [latitude, longitude], as people write it
 */
export async function geocodeReverse(coordinate: number[], context: ToolContext): Promise<AgentResult> {
  const [lat, lon] = coordinate;
  if (coordinate.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return message(
      `The coordinate ${JSON.stringify(coordinate)} is incorrect. It should be an array with 2 numbers, latitude first, such as [51.5073219, -0.1276474].`,
    );
  }

  context.status(`Nominatim reverse geocoding for ${lat}, ${lon}`);
  const params = new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4), format: "json" });
  const result = await fetchJson<NominatimPlace>(`${REVERSE_URL}?${params.toString()}`);
  if (result.error !== undefined || result.display_name === undefined) {
    return message(`Nominatim found no address at ${lat}, ${lon}${result.error === undefined ? "" : `: ${result.error}`}`);
  }
  return placeResult(`Location at ${lat}, ${lon}`, result, context);
}

function osmLink(place: NominatimPlace): string {
  const types: Record<string, string> = { node: "node", way: "way", relation: "relation", N: "node", W: "way", R: "relation" };
  const type = place.osm_type === undefined ? undefined : types[place.osm_type];
  return type !== undefined && place.osm_id !== undefined
    ? `${OSM_URL}${type}/${place.osm_id}`
    : `${OSM_URL}?mlat=${place.lat}&mlon=${place.lon}#map=16/${place.lat}/${place.lon}`;
}

/**
 * @returns The place as markdown and data, registered as a source so that it can be cited
 */
function placeResult(heading: string, place: NominatimPlace, context: ToolContext): AgentResult {
  const url = osmLink(place);
  const type = [place.class, place.type].filter((part) => part !== undefined).join(" / ") || place.addresstype || "unknown";
  const address = Object.entries(place.address ?? {})
    .filter(([key]) => !key.startsWith("ISO3166"))
    .map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`);
  const tags = Object.entries(place.extratags ?? {}).map(([key, value]) => `${key}: ${value}`);

  const lines = [
    `Name: ${place.name || place.display_name}`,
    `Display name: ${place.display_name}`,
    `Latitude ${place.lat}, longitude ${place.lon}`,
    `Type: ${type}`,
    ...(address.length > 0 ? [`Address: ${address.join("; ")}`] : []),
    ...(tags.length > 0 ? [`Extra tags: ${tags.join("; ")}`] : []),
  ];
  const text = lines.join("\n");
  const id = context.evidence.registerSource(`OpenStreetMap: ${place.display_name}`, url, text, text, [
    `Display name: ${place.display_name}`,
    `Latitude ${place.lat}, longitude ${place.lon}`,
  ]);
  const cite = id === undefined ? "" : ` [${id}]`;

  const markdown = [
    `## ${heading}`,
    lines.map((line) => `- ${line}`).join("\n") + cite,
    `[View on OpenStreetMap](${url})`,
    `_${place.licence ?? "Data © OpenStreetMap contributors, ODbL 1.0. http://osm.org/copyright"}_`,
  ].join("\n\n");

  return {
    markdown,
    data: {
      name: place.name || place.display_name,
      displayName: place.display_name,
      lat: place.lat === undefined ? undefined : Number(place.lat),
      lon: place.lon === undefined ? undefined : Number(place.lon),
      type: type,
      addressType: place.addresstype,
      address: place.address,
      extratags: place.extratags,
      placeId: place.place_id,
      osmUrl: url,
      sourceId: id,
    },
  };
}
