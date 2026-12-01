#!/usr/bin/env node
/**
 * MCP server: the research assistant's Nominatim search and reverse geocoding agents.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { geocodeReverse, geocodeSearch } from "./agent.ts";

await serve({
  name: "research-geocoding",
  instructions:
    "Finds places with OpenStreetMap Nominatim. geocode_search turns a name such as a city, street or country into a coordinate; geocode_reverse turns a coordinate into the name and address of the place there. Results include an OpenStreetMap link.",
  defaultPort: 3110,
  tools: [
    defineTool({
      name: "geocode_search",
      title: "Nominatim search agent",
      description:
        "Searches for geolocations based on search terms, such as cities, streets, or countries, and returns the coordinate of the most likely match. " +
        "It uses the Nominatim API of OpenStreetMap; when there are several matches, a model picks the one most likely meant. " +
        "Returns the name, display name, latitude and longitude, type, address and an OpenStreetMap link, with a source id like [S1]. Polygons are not returned.",
      inputSchema: {
        search: z.string().min(1).describe("A string containing the term you are looking for, like London."),
        about: z
          .string()
          .optional()
          .describe("Optional: what the place is wanted for or where it should be, to pick the right one of places with the same name."),
      },
      questionOf: ({ search }) => search,
      run: ({ search, about }, context) => geocodeSearch(search, about, context),
    }),
    defineTool({
      name: "geocode_reverse",
      title: "Nominatim reverse geocoding agent",
      description:
        "Reverse geocoding generates an address from a coordinate given as latitude and longitude. " +
        "Returns detailed information about the location, such as the country it is in, whether it is within a city, and other geocoding information, with an OpenStreetMap link. " +
        "Response information is limited to geospatial names only.",
      inputSchema: {
        coordinate: z.array(z.number()).length(2).describe("Coordinate, [latitude, longitude], like [52.3451141, 4.8409387]"),
      },
      questionOf: ({ coordinate }) => coordinate.join(", "),
      run: ({ coordinate }, context) => geocodeReverse(coordinate, context),
    }),
  ],
});
