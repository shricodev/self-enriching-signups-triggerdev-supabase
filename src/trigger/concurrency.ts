import { concurrencyLimit } from "@trigger.dev/sdk";
import { enrichmentConcurrency } from "@/config/research";

// Person and company research draw from one pool, so the number of agents
// calling Claude and Exa at once is capped no matter how the work is split.
export const researchLimit = concurrencyLimit({ name: "research", total: enrichmentConcurrency.research });

export const researchRetry = {
  maxAttempts: 3,
  minTimeoutInMs: 2_000,
  maxTimeoutInMs: 30_000,
  factor: 2,
  randomize: true,
} as const;
