/**
 * Tools to turn HTML pages into text that a model can read.
 * Ported from the research assistant's src/services/html.service.ts. The browser's DOMParser is replaced by linkedom.
 */
import { DOMParser } from "linkedom";
import TurndownService from "turndown";

export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html") as unknown as Document;
}

/**
 * Removes the things a model can't see, like class / style / images, etc.
 */
export function simplifyDocument(doc: Document): Document {
  doc.querySelectorAll("*").forEach((element) => {
    if (element.tagName === "STYLE" || element.tagName === "IMG" || element.tagName === "SCRIPT") {
      element.remove();
    } else {
      element.removeAttribute("class");
      element.removeAttribute("style");
      if (element.getAttribute("href")) {
        element.setAttribute("href", "");
      }
    }
  });
  return doc;
}

/**
 * @param node A document or element
 * @returns The content as markdown, with '#' headings so that the RAG module can split on them
 */
export function toMarkdown(node: Document | Element): string {
  const html = "body" in node ? (node.body?.innerHTML ?? "") : node.innerHTML;
  return new TurndownService({ headingStyle: "atx" }).turndown(html);
}
