import { tool } from "ai";
import { z } from "zod";
import { runSearch, toolOutputSchema, withToolLog, type ResearchContext } from "@/lib/ai/research-context";

const inputSchema = z.object({
  query: z.string().min(3).max(200).describe("What to look for, in plain words."),
  site: z
    .string()
    .max(100)
    .nullable()
    .describe("Optional domain to restrict the search to, e.g. the company's own domain for its blog or careers page."),
});

const hostnamePattern = /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export function parseSite(site: string | null): string | null {
  if (!site) return null;
  const hostname = site
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0];
  return hostnamePattern.test(hostname) ? hostname : null;
}

export function createSearchWebTool(context: ResearchContext) {
  return tool({
    description:
      "General web search for supporting material: official company pages, engineering blogs, documentation, careers pages and job postings, announcements, professional articles and conference talks.",
    inputSchema,
    outputSchema: toolOutputSchema,
    execute: ({ query, site }) => {
      const hostname = parseSite(site);
      return withToolLog(context, "searchWeb", { query, site: hostname }, () =>
        runSearch(context, query.replace(/\s+/g, " ").trim(), {
          highlightQuery: query,
          ...(hostname ? { includeDomains: [hostname] } : {}),
        }),
      );
    },
  });
}
