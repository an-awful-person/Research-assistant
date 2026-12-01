/**
 * Searches and reads doctrine documents at their sources.
 * Copied from search() and readDocument() in the research assistant's server/index.ts, which the browser called as
 * /research-api/doctrine/search and /research-api/doctrine/text.
 */
import { findDesignation, findUploadedDesignation, searchTermsFor } from "../../shared/research/designation.ts";
import { readDistribution, type Distribution } from "../../shared/research/distribution.ts";
import { searchCrossref } from "../../shared/research/providers/crossref.ts";
import { readGovuk, searchGovuk } from "../../shared/research/providers/govuk.ts";
import { readInternetArchive, searchInternetArchive, searchInternetArchiveTitle } from "../../shared/research/providers/internetArchive.ts";
import { readOverheid, searchOverheid } from "../../shared/research/providers/overheid.ts";
import type { DocumentText, DoctrineDocument, FurtherReading, SourceId } from "../../shared/research/types.ts";

export type { DoctrineDocument };

export type DoctrineSearchResponse = {
  documents: DoctrineDocument[];
  requestedDesignation: string | null;
  furtherReading: FurtherReading[];
  failedSources: string[];
};

export type DoctrineTextResponse = { distribution: Distribution; pages: string[]; pageUrl: string };

const CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_CACHED_ITEMS = 30;
const MAX_QUERY_LENGTH = 200;

const readers: Record<SourceId, (ref: string) => Promise<DocumentText>> = {
  govuk: readGovuk,
  archive: readInternetArchive,
  overheid: readOverheid,
};

const cache = new Map<string, { at: number; value: unknown }>();

/** Kept in memory only, and only for a limited time. */
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const entry = cache.get(key);
  if (entry !== undefined && Date.now() - entry.at < CACHE_MS) {
    return entry.value as T;
  }

  const value = await load();
  cache.set(key, { at: Date.now(), value: value });
  if (cache.size > MAX_CACHED_ITEMS) {
    cache.delete(cache.keys().next().value as string);
  }
  return value;
}

/**
 * @param topic What to search for
 * @param question The question, which may name the document that is asked for
 */
export function searchDoctrine(topic: string, question: string, log: (message: string) => void): Promise<DoctrineSearchResponse> {
  const query = topic.trim().slice(0, MAX_QUERY_LENGTH);
  const requested = findDesignation(`${query} ${question}`);
  return cached(`search:${query.toLowerCase()}:${requested}`, () => search(query, requested, log));
}

async function search(query: string, requested: string | undefined, log: (message: string) => void): Promise<DoctrineSearchResponse> {
  const sources: [string, Promise<DoctrineDocument[]>][] = [
    ["GOV.UK", searchGovuk(requested ?? query)],
    ["Internet Archive", searchInternetArchive(query)],
    ["Overheid.nl", searchOverheid(query)],
  ];
  if (requested !== undefined) {
    searchTermsFor(requested).forEach((term) => {
      sources.push(["Internet Archive", searchInternetArchiveTitle(term)]);
    });
  }
  const [results, further] = await Promise.all([
    Promise.allSettled(sources.map(([, documents]) => documents)),
    searchCrossref(query).catch((): FurtherReading[] => []),
  ]);

  const failedSources: string[] = [];
  const documents: DoctrineDocument[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      documents.push(...result.value);
    } else {
      log(`${sources[index][0]} search failed: ${result.reason instanceof Error ? result.reason.message : result.reason}`);
      failedSources.push(sources[index][0]);
    }
  });

  const seen = new Set<string>();
  const unique = documents
    .filter((document) => {
      const key = `${document.source}:${document.ref}`;
      const isNew = !seen.has(key);
      seen.add(key);
      return isNew;
    })
    .map((document) => ({
      ...document,
      designation: document.source === "archive" ? findUploadedDesignation(document.title) : findDesignation(document.title),
    }));

  return {
    documents: unique,
    requestedDesignation: requested ?? null,
    furtherReading: further,
    failedSources: [...new Set(failedSources)],
  };
}

export async function readDoctrineDocument(source: SourceId, ref: string): Promise<DoctrineTextResponse> {
  if (!Object.hasOwn(readers, source) || ref === "") {
    throw new Error("A source and reference are needed");
  }
  return cached(`text:${source}:${ref}`, () => readDocument(source, ref));
}

async function readDocument(source: SourceId, ref: string): Promise<DoctrineTextResponse> {
  const text = await readers[source](ref);
  const distribution = readDistribution(text.pages);

  // The text of a document marked as restricted is never returned.
  if (distribution.status === "restricted") {
    return { distribution: distribution, pages: [], pageUrl: "" };
  }
  return {
    distribution:
      distribution.status === "unknown" && text.officiallyPublished
        ? { status: "public", statement: "Published by the government at its official site." }
        : distribution,
    pages: text.pages,
    pageUrl: text.pageUrl,
  };
}
