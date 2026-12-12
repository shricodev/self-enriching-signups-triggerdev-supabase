import type { Basis, Citation, Confidence, Evidence, Finding, SourceParty, SourceSummary } from "@/lib/ai/schemas";
import { getHostname, isSameOrSubdomain } from "./email";

export type Source = {
  id: string;
  url: string;
  title: string;
  // exactly what the model was shown for this source, so quotes can be checked against it
  text: string;
  party: SourceParty;
  retrievedAt: string;
};

const MAX_EXCERPT_LENGTH = 320;
const MAX_EVIDENCE_PER_FINDING = 3;

// Shortest quote worth trusting. Below this a "quote" matches almost any page.
// It can't be much higher: the structured lines Exa returns for people and
// companies are short ("Employees: 120"), and those are often the best evidence.
export const MIN_QUOTE_LENGTH = 10;
const MIN_SEGMENT_LENGTH = 8;

function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${host}${path}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

// Every result a research tool returns goes through here. The model only ever
// sees the short ids, and nothing gets persisted with a URL that isn't in this
// registry.
export class SourceRegistry {
  private readonly sources = new Map<string, Source>();
  private readonly idsByUrl = new Map<string, string>();

  constructor(
    private readonly companyDomain: string | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  add(input: { url: string; title: string | null; text: string }): Source {
    const key = canonicalUrl(input.url);
    const text = input.text.trim();

    const existingId = this.idsByUrl.get(key);
    if (existingId) {
      const existing = this.sources.get(existingId)!;
      // fetching a page later usually returns more than the search excerpt did
      if (text && !existing.text.includes(text)) {
        existing.text = existing.text ? `${existing.text}\n\n${text}` : text;
      }
      return existing;
    }

    const hostname = getHostname(input.url);
    const isFirstParty = Boolean(hostname && this.companyDomain && isSameOrSubdomain(hostname, this.companyDomain));

    const source: Source = {
      id: `s${this.sources.size + 1}`,
      url: input.url,
      title: input.title?.trim() || hostname || input.url,
      text,
      party: isFirstParty ? "first" : "third",
      retrievedAt: this.now().toISOString(),
    };

    this.sources.set(source.id, source);
    this.idsByUrl.set(key, source.id);
    return source;
  }

  get(id: string): Source | undefined {
    return this.sources.get(id.trim());
  }

  list(): Source[] {
    return [...this.sources.values()];
  }

  summaries(): SourceSummary[] {
    return this.list().map(({ id, url, title, party, retrievedAt }) => ({ id, url, title, party, retrievedAt }));
  }
}

// Models tidy up what they quote: straight quotes become curly, markdown
// disappears, whitespace collapses. Compare on a form where none of that matters.
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/[​-‍﻿]/g, "")
    .replace(/[*_`#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// True when the quote really is in the source. An ellipsis splits the quote
// into parts that each have to be present.
export function isQuoteInSource(quote: string, sourceText: string): boolean {
  const haystack = normalizeForMatch(sourceText);
  const segments = quote
    .split(/\[?\.{3,}\]?|…/)
    .map(normalizeForMatch)
    .filter((segment) => segment.length >= MIN_SEGMENT_LENGTH);

  if (segments.length === 0) return false;

  const quotedLength = segments.reduce((total, segment) => total + segment.length, 0);
  if (quotedLength < MIN_QUOTE_LENGTH) return false;

  return segments.every((segment) => haystack.includes(segment));
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

// Turns the model's citations into evidence. A citation survives only if its
// source id exists and its quote is actually in what that source returned.
export function resolveCitations(citations: Citation[], registry: SourceRegistry): Evidence[] {
  const evidence: Evidence[] = [];
  const seen = new Set<string>();

  for (const citation of citations) {
    const source = registry.get(citation.sourceId);
    if (!source) continue;
    if (!isQuoteInSource(citation.quote, source.text)) continue;

    const excerpt = truncate(citation.quote, MAX_EXCERPT_LENGTH);
    const key = `${source.id}:${normalizeForMatch(excerpt)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    evidence.push({
      sourceId: source.id,
      url: source.url,
      title: source.title,
      excerpt,
      retrievedAt: source.retrievedAt,
      party: source.party,
    });

    if (evidence.length === MAX_EVIDENCE_PER_FINDING) break;
  }

  return evidence;
}

const fillerWords = new Set(["of", "and", "the", "at", "for", "in", "a", "an", "to"]);

function significantTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(/[^\p{L}\p{N}+]+/u)
    .filter((token) => token.length > 1 && !fillerWords.has(token));
}

// Whether the words of a short value (a job title, say) show up in its own
// evidence. A real quote can still be attached to a value it doesn't support.
export function isValueInEvidence(value: string, evidence: Evidence[]): boolean {
  const tokens = significantTokens(value);
  if (tokens.length === 0) return false;
  const excerptTokens = new Set(evidence.flatMap((item) => significantTokens(item.excerpt)));
  return tokens.every((token) => excerptTokens.has(token));
}

type CitedFinding<T> = { value: T | null; confidence: Confidence; basis: Basis; citations: Citation[] };

export function unknownFinding<T>(): Finding<T> {
  return { value: null, confidence: "low", basis: "inferred", evidence: [] };
}

// A value with no surviving evidence is treated as not found at all.
// `valueMustAppear` is for short factual values where "verified" should mean
// the source literally says it.
export function resolveFinding<T>(
  cited: CitedFinding<T>,
  registry: SourceRegistry,
  options: { valueMustAppear?: boolean } = {},
): Finding<T> {
  if (cited.value === null) return unknownFinding();

  const evidence = resolveCitations(cited.citations, registry);
  if (evidence.length === 0) return unknownFinding();

  let { basis, confidence } = cited;
  if (
    options.valueMustAppear &&
    basis === "verified" &&
    typeof cited.value === "string" &&
    !isValueInEvidence(cited.value, evidence)
  ) {
    basis = "estimated";
    if (confidence === "high") confidence = "medium";
  }

  return { value: cited.value, confidence, basis, evidence };
}

// For list items (products, roles, signals): keep only the ones with evidence.
export function resolveCitedItems<T extends { citations: Citation[] }, R>(
  items: T[],
  registry: SourceRegistry,
  toResult: (item: T, evidence: Evidence[]) => R,
): R[] {
  return items.flatMap((item) => {
    const evidence = resolveCitations(item.citations, registry);
    return evidence.length > 0 ? [toResult(item, evidence)] : [];
  });
}
