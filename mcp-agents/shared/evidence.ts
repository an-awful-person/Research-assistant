/**
 * Keeps track of the sources one tool call read, so that sources are decided by code and not guessed.
 * Ported from the research assistant's src/assistant/services/evidence.service.ts: only what an agent needs to register
 * a source and give it an id. Checking the final answer is left to the model that calls the tool.
 */

export type Source = {
  /** The id to cite it by, like S1. */
  id: string;
  title: string;
  url: string;
  /** The passages of the source the answer is based on, which really are in the text that was read. */
  quotes: string[];
  /** If the quotes were picked by matching the answer, because the model didn't copy them exactly. */
  automatic: boolean;
};

const MAX_CONTEXT_LENGTH = 300;
const MIN_DISTINCTIVE_WORD_LENGTH = 4;
/** How well a sentence of a source has to match an agent's answer to count as what it was based on. */
const MIN_SENTENCE_SCORE = 3;
const MAX_MATCHED_SENTENCES = 3;

/** An answer of an agent saying that what it read doesn't answer the question. */
const NOT_FOUND = /\b(?:do(?:es)?n['’]?t|do(?:es)? not|no|not|none of|cannot|can['’]?t|could not|couldn['’]?t)\b[^.]{0,60}\b(?:mention|contain|say|state|provide|include|answer|information|found|specify|discuss)/i;

const NUMBER = /(?<![\p{L}\p{N}.,_])(?<!\p{L}[-–])\d+(?:[.,]\d+)*(?![\p{L}\p{N}])/gu;

// Words that say nothing about whether an answer came from a source.
const IGNORED_WORDS = new Set([
  "about", "according", "also", "answer", "article", "based", "been", "being", "could", "does", "from",
  "have", "into", "mentioned", "more", "other", "page", "paper", "said", "says", "some", "source",
  "stated", "states", "such", "text", "than", "that", "their", "them", "then", "there", "these", "they",
  "this", "used", "uses", "using", "very", "was", "were", "what", "when", "where", "which", "while",
  "wikipedia", "will", "with", "would",
]);

/**
 * @returns The text in the form that quotes are compared in
 */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}.,]+/gu, " ").replace(/[.,](?!\p{N})/gu, " ").replace(/\s+/g, " ").trim();
}

/** The sources of one tool call. */
export class Evidence {
  private _sources = new Map<string, Source & { text: string; key: string }>();
  private _question: string;

  /**
   * @param question The question being answered, whose own words and numbers don't count as evidence
   */
  constructor(question: string) {
    this._question = question;
  }

  get question(): string {
    return this._question;
  }

  get sources(): Source[] {
    return [...this._sources.values()].map(({ id, title, url, quotes, automatic }) => ({ id, title, url, quotes, automatic }));
  }

  /**
   * Records a source an agent read, and gives it an id that an answer can cite it by.
   * Models often don't copy the passages they used exactly, so then the sentences that best match the agent's
   * answer are used instead, which still lets the reader check where it came from.
   * @param title The name of the source
   * @param url The link to the source
   * @param retrievedText The text the agent was given
   * @param answer What the agent answered from it
   * @param quotes The quotes the agent says its answer is based on
   * @param key What keeps this source apart from others, if that isn't its link. An opened page is a different source
   *   than its description in search results.
   * @returns The id to cite it by, like S1, or undefined if the answer doesn't draw on it
   */
  registerSource(title: string, url: string, retrievedText: string, answer: string, quotes: string[], key: string = url): string | undefined {
    const verifiedQuotes = this.verifiedQuotes(quotes, retrievedText);
    const automatic = verifiedQuotes.length === 0;
    if (automatic && NOT_FOUND.test(answer)) {
      return undefined;
    }
    const supporting = automatic ? this.matchingSentences(retrievedText, answer, MAX_MATCHED_SENTENCES) : verifiedQuotes;
    if (supporting.length === 0) {
      return undefined;
    }

    const existing = [...this._sources.values()].find((known) => known.key === key);
    const id = existing?.id ?? `S${this._sources.size + 1}`;
    this._sources.set(id, {
      id: id,
      title: existing?.title ?? title,
      url: url,
      key: key,
      text: existing === undefined ? retrievedText : `${existing.text}\n${retrievedText}`,
      quotes: [...new Set([...(existing?.quotes ?? []), ...supporting])],
      automatic: (existing?.automatic ?? true) && automatic,
    });
    return id;
  }

  private verifiedQuotes(quotes: string[], retrievedText: string): string[] {
    const text = normalize(retrievedText);
    return quotes.filter((quote) => {
      const normalizedQuote = normalize(quote);
      const isMeaningful = normalizedQuote.includes(" ") || /\d/.test(normalizedQuote);
      return isMeaningful && text.includes(normalizedQuote);
    });
  }

  /**
   * @returns The sentences of a text that best match an answer, best first
   */
  private matchingSentences(text: string, answer: string, max: number): string[] {
    const answerWords = [...new Set(this.distinctiveWords(answer))];
    const questionNumbers = this.numbersIn(this._question);
    const answerNumbers = this.numbersIn(answer).filter((number) => !questionNumbers.includes(number));
    if (answerWords.length === 0 && answerNumbers.length === 0) {
      return [];
    }

    return text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length >= 20)
      .map((sentence) => {
        const words = new Set(normalize(sentence).split(" "));
        const numbers = this.numbersIn(sentence);
        const score = answerWords.filter((word) => words.has(word)).length
          + 2 * answerNumbers.filter((number) => numbers.includes(number)).length;
        return { sentence: sentence, score: score };
      })
      .filter((candidate) => candidate.score >= MIN_SENTENCE_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, max)
      .map((candidate) => candidate.sentence.slice(0, MAX_CONTEXT_LENGTH).trim());
  }

  private numbersIn(text: string): string[] {
    // The numbers of a list and the digits in a link say nothing about the facts in a text.
    const relevantText = text.replace(/https?:\/\/\S+/g, " ").replace(/(^|[\s:;])\d{1,2}[.)](?=\s)/g, "$1");
    return (relevantText.match(NUMBER) ?? [])
      .map((number) => number.replace(/,/g, ""))
      // A date can be written as 2025-04-01 or as April 1.
      .map((number) => number.replace(/^0+(?=\d)/, ""));
  }

  /**
   * @returns The words of a text that add something to the question, which is where the actual answer is.
   */
  private distinctiveWords(text: string): string[] {
    const questionWords = new Set(normalize(this._question).split(" "));
    return normalize(text.replace(/https?:\/\/\S+/g, " "))
      .split(" ")
      .filter((word) => word.length >= MIN_DISTINCTIVE_WORD_LENGTH && !IGNORED_WORDS.has(word) && !questionWords.has(word));
  }
}
