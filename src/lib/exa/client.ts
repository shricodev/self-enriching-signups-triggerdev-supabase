import Exa, { ExaError } from "exa-js";
import { sourceTextLimits } from "@/config/research";

// The only module that talks to Exa. It returns plain results with one text
// field per page: exactly the string the model gets to read, and therefore the
// string its quotes are later checked against.

export type ExaClient = Exa;

export function createExaClient(apiKey: string): ExaClient {
  return new Exa(apiKey);
}

export type ExaPage = { url: string; title: string | null; text: string };
export type ExaResponse = { pages: ExaPage[]; costDollars: number };

export type ExaSearchOptions = {
  category?: "people" | "company";
  numResults: number;
  // steers which passages Exa picks as highlights
  highlightQuery?: string;
  includeDomains?: string[];
};

type RawEntity = { type: string; properties?: Record<string, unknown> | null };
type RawResult = {
  url: string;
  title: string | null;
  text?: string;
  highlights?: string[];
  entities?: RawEntity[];
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const asText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

// Exa attaches structured data to people and company results. Only the
// professional parts are kept: a person's location and education are returned
// by the API but have nothing to do with qualifying a signup.
export function describeEntity(entity: RawEntity): string | null {
  const properties = asRecord(entity.properties);
  const lines: string[] = [];

  if (entity.type === "person") {
    const name = asText(properties.name);
    if (name) lines.push(`Name: ${name}`);
    const history = Array.isArray(properties.workHistory) ? properties.workHistory : [];
    for (const entry of history.slice(0, 6)) {
      const job = asRecord(entry);
      const title = asText(job.title);
      const company = asText(asRecord(job.company).name);
      if (!title && !company) continue;
      const dates = asRecord(job.dates);
      const from = asText(dates.from)?.slice(0, 7);
      const to = asText(dates.to)?.slice(0, 7);
      const period = from ? ` (${from} to ${to ?? "present"})` : "";
      lines.push(`Role: ${title ?? "Unknown title"} at ${company ?? "unknown company"}${period}`);
    }
  } else if (entity.type === "company") {
    const name = asText(properties.name);
    if (name) lines.push(`Company: ${name}`);
    const description = asText(properties.description);
    if (description) lines.push(`Description: ${description}`);
    if (typeof properties.foundedYear === "number") lines.push(`Founded: ${properties.foundedYear}`);
    const employees = asRecord(properties.workforce).total;
    if (typeof employees === "number") lines.push(`Employees: ${employees}`);
    const headquarters = asRecord(properties.headquarters);
    const location = [asText(headquarters.city), asText(headquarters.country)].filter(Boolean).join(", ");
    if (location) lines.push(`Headquarters: ${location}`);
    const funding = asRecord(properties.financials).fundingTotal;
    if (typeof funding === "number") lines.push(`Total funding: $${funding}`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

export function toPage(result: RawResult, maxCharacters: number): ExaPage {
  const parts: string[] = [];
  for (const entity of result.entities ?? []) {
    const described = describeEntity(entity);
    if (described) parts.push(described);
  }
  const text = result.text?.trim() ?? "";
  // highlights are passages of the page; skip the ones the text already covers
  for (const highlight of result.highlights ?? []) {
    const passage = highlight.trim();
    if (passage && !text.includes(passage)) parts.push(passage);
  }
  if (text) parts.push(text);

  return {
    url: result.url,
    title: result.title,
    text: parts.join("\n\n").slice(0, maxCharacters + 1_000),
  };
}

export async function searchExa(exa: ExaClient, query: string, options: ExaSearchOptions): Promise<ExaResponse> {
  const response = await exa.search(query, {
    type: "auto",
    numResults: options.numResults,
    ...(options.category ? { category: options.category } : {}),
    ...(options.includeDomains?.length ? { includeDomains: options.includeDomains } : {}),
    contents: {
      text: { maxCharacters: sourceTextLimits.searchResult },
      highlights: options.highlightQuery ? { query: options.highlightQuery } : true,
    },
  });

  return {
    pages: response.results.map((result) => toPage(result as RawResult, sourceTextLimits.searchResult)),
    costDollars: response.costDollars?.total ?? 0,
  };
}

export async function getExaContents(exa: ExaClient, urls: string[]): Promise<ExaResponse> {
  const response = await exa.getContents(urls, {
    text: { maxCharacters: sourceTextLimits.pageContents },
  });

  return {
    pages: response.results
      .map((result) => toPage(result as RawResult, sourceTextLimits.pageContents))
      .filter((page) => page.text !== ""),
    costDollars: response.costDollars?.total ?? 0,
  };
}

export type ProviderFailure = "fatal" | "retryable";

// fatal: the request can never work as sent (bad key, no credits, bad input).
// retryable: rate limits, overload, timeouts and anything network shaped.
export function classifyExaError(error: unknown): ProviderFailure {
  if (error instanceof ExaError) {
    if (error.statusCode === 408 || error.statusCode === 429 || error.statusCode >= 500) return "retryable";
    return "fatal";
  }
  return "retryable";
}

export function describeExaError(error: unknown): string {
  if (error instanceof ExaError) return `exa responded ${error.statusCode}`;
  return error instanceof Error ? `exa request failed: ${error.name}` : "exa request failed";
}
