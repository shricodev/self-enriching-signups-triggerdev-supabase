import { z } from "zod";
import type { ResearchLimits } from "@/config/research";
import { sourcePartySchema } from "@/lib/ai/schemas";
import {
  classifyExaError,
  describeExaError,
  getExaContents,
  searchExa,
  type ExaClient,
  type ExaPage,
  type ExaSearchOptions,
} from "@/lib/exa/client";
import type { SourceRegistry } from "@/lib/leads/evidence";

// Counts down what one research task may still do. take* is synchronous on
// purpose: when the model asks for three searches in a single step, the tool
// calls start together, and an await before the decrement would let all of
// them through a limit of one.
export class ResearchBudget {
  private searches: number;
  private retrievals: number;

  constructor(limits: ResearchLimits) {
    this.searches = limits.maxSearches;
    this.retrievals = limits.maxContentRetrievals;
  }

  takeSearch(): boolean {
    if (this.searches <= 0) return false;
    this.searches -= 1;
    return true;
  }

  // grants as many of the requested page fetches as are left
  takeRetrievals(requested: number): number {
    const granted = Math.max(0, Math.min(requested, this.retrievals));
    this.retrievals -= granted;
    return granted;
  }

  get searchesRemaining() {
    return this.searches;
  }

  get retrievalsRemaining() {
    return this.retrievals;
  }
}

// Everything the tools of one research task share.
export type ResearchContext = {
  exa: ExaClient;
  registry: SourceRegistry;
  budget: ResearchBudget;
  limits: ResearchLimits;
  companyDomain: string | null;
  usage: { searches: number; contentRetrievals: number; exaCostDollars: number };
  // an error thrown inside a tool is handed to the model as a tool error
  // instead of failing the call, so provider failures are noted here and dealt
  // with after the loop
  failures: { fatal: string | null; transient: string | null };
  // lets the task log each tool call without the tools knowing about Trigger.dev
  onToolResult?: (event: { tool: string; input: unknown; sourceIds: string[]; note: string | null }) => void;
};

export async function withToolLog(
  context: ResearchContext,
  tool: string,
  input: unknown,
  run: () => Promise<ToolOutput>,
): Promise<ToolOutput> {
  const result = await run();
  context.onToolResult?.({ tool, input, sourceIds: result.results.map((item) => item.sourceId), note: result.note });
  return result;
}

export const toolOutputSchema = z.object({
  results: z.array(
    z.object({
      sourceId: z.string(),
      url: z.string(),
      title: z.string(),
      party: sourcePartySchema,
      text: z.string(),
    }),
  ),
  searchesRemaining: z.number(),
  pageFetchesRemaining: z.number(),
  note: z.string().nullable(),
});
export type ToolOutput = z.infer<typeof toolOutputSchema>;

function output(context: ResearchContext, pages: ExaPage[], note: string | null): ToolOutput {
  return {
    results: pages.map((page) => {
      const source = context.registry.add(page);
      // the registry's copy, so the model reads exactly what quotes are checked against
      return { sourceId: source.id, url: source.url, title: source.title, party: source.party, text: source.text };
    }),
    searchesRemaining: context.budget.searchesRemaining,
    pageFetchesRemaining: context.budget.retrievalsRemaining,
    note,
  };
}

function noteFailure(context: ResearchContext, error: unknown): string {
  const description = describeExaError(error);
  if (classifyExaError(error) === "fatal") {
    context.failures.fatal ??= description;
    return "The search provider rejected the request. Stop searching and report what you have.";
  }
  context.failures.transient ??= description;
  return "The search provider is temporarily unavailable. Continue with the sources you already have.";
}

export async function runSearch(
  context: ResearchContext,
  query: string,
  options: Omit<ExaSearchOptions, "numResults">,
  sort?: (pages: ExaPage[]) => ExaPage[],
): Promise<ToolOutput> {
  if (context.failures.fatal) return output(context, [], "The search provider rejected an earlier request.");
  if (!context.budget.takeSearch()) {
    return output(context, [], "Search limit reached. Work with the sources you already have.");
  }

  try {
    context.usage.searches += 1;
    const response = await searchExa(context.exa, query, {
      ...options,
      numResults: context.limits.resultsPerSearch,
    });
    context.usage.exaCostDollars += response.costDollars;
    const pages = sort ? sort(response.pages) : response.pages;
    return output(context, pages, pages.length === 0 ? "No results." : null);
  } catch (error) {
    return output(context, [], noteFailure(context, error));
  }
}

export async function runContentRetrieval(
  context: ResearchContext,
  urls: string[],
  rejected: string[],
): Promise<ToolOutput> {
  const rejection =
    rejected.length > 0
      ? `Not fetched (only sources already found, or pages on the company's own domain, can be fetched): ${rejected.join(", ")}.`
      : null;

  if (context.failures.fatal) return output(context, [], "The search provider rejected an earlier request.");
  if (urls.length === 0) return output(context, [], rejection ?? "Nothing to fetch.");

  const granted = context.budget.takeRetrievals(urls.length);
  if (granted === 0) return output(context, [], "Page fetch limit reached. Work with the sources you already have.");

  try {
    context.usage.contentRetrievals += granted;
    const response = await getExaContents(context.exa, urls.slice(0, granted));
    context.usage.exaCostDollars += response.costDollars;
    const notes = [
      rejection,
      granted < urls.length ? `Only ${granted} of ${urls.length} pages fetched: page fetch limit reached.` : null,
      response.pages.length === 0 ? "The pages returned no readable text." : null,
    ].filter(Boolean);
    return output(context, response.pages, notes.length > 0 ? notes.join(" ") : null);
  } catch (error) {
    return output(context, [], noteFailure(context, error));
  }
}
