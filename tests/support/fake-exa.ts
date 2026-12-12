import { ExaError } from "exa-js";
import type { ExaClient } from "@/lib/exa/client";

// Stands in for exa-js in tests. Records the calls it receives and answers
// from a queue; a queued Error is thrown instead of returned.

type Result = { url: string; title: string | null; text?: string; highlights?: string[]; entities?: unknown[] };
type Reply = { results: Result[]; costDollars?: { total: number } } | Error;

export function page(index: number, overrides: Partial<Result> = {}): Result {
  return {
    url: `https://site-${index}.test/page`,
    title: `Result ${index}`,
    text: `This is the full text of result number ${index}.`,
    ...overrides,
  };
}

export function createFakeExa(replies: Reply[] = []) {
  const calls: { method: "search" | "getContents"; query?: string; urls?: string[]; options: Record<string, unknown> }[] = [];
  const next = (): Reply => replies.shift() ?? { results: [], costDollars: { total: 0 } };

  const answer = async () => {
    // yield first, the way a network call would, so concurrent callers interleave
    await Promise.resolve();
    const reply = next();
    if (reply instanceof Error) throw reply;
    return { requestId: "test", ...reply };
  };

  const exa = {
    search: (query: string, options: Record<string, unknown>) => {
      calls.push({ method: "search", query, options });
      return answer();
    },
    getContents: (urls: string[], options: Record<string, unknown>) => {
      calls.push({ method: "getContents", urls, options });
      return answer();
    },
  };

  return { exa: exa as unknown as ExaClient, calls };
}

export const exaError = (statusCode: number) => new ExaError(`request failed with ${statusCode}`, statusCode);
