// Hard limits for one research task. Enforced in the tools, not just mentioned
// in the prompt, so a model that asks for more simply gets told no.

export const personResearchLimits = {
  maxSearches: 4,
  maxContentRetrievals: 3,
  maxSteps: 8,
  resultsPerSearch: 5,
} as const;

export const companyResearchLimits = {
  maxSearches: 5,
  maxContentRetrievals: 3,
  maxSteps: 8,
  resultsPerSearch: 5,
} as const;

export type ResearchLimits = {
  maxSearches: number;
  maxContentRetrievals: number;
  maxSteps: number;
  resultsPerSearch: number;
};

// Characters of page text kept per source. Enough to quote from, small enough
// that eight steps of results stay cheap.
export const sourceTextLimits = {
  searchResult: 1_500,
  pageContents: 6_000,
} as const;

export const enrichmentConcurrency = {
  enrichments: 5,
  // two research tasks per enrichment
  research: 10,
} as const;
