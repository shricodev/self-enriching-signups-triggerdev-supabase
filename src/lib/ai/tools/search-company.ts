import { tool } from "ai";
import { z } from "zod";
import { runSearch, toolOutputSchema, withToolLog, type ResearchContext } from "@/lib/ai/research-context";
import type { ExaPage } from "@/lib/exa/client";
import { getHostname, isSameOrSubdomain } from "@/lib/leads/email";

export type CompanySearchSubject = { companyName: string; companyDomain: string | null };

const inputSchema = z.object({
  keywords: z.string().max(80).nullable().describe("Optional extra terms, e.g. an industry or product name."),
});

export function buildCompanyQuery(subject: CompanySearchSubject, input: z.infer<typeof inputSchema>): string {
  return [subject.companyName, subject.companyDomain, input.keywords]
    .map((part) => part?.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
}

// Company names collide all the time. Results on the domain the signup gave
// (or the work email's domain) go first so the model reads the right one first.
export function prioritizeCompanyDomain(pages: ExaPage[], companyDomain: string | null): ExaPage[] {
  if (!companyDomain) return pages;
  const onDomain = (page: ExaPage) => {
    const hostname = getHostname(page.url);
    return Boolean(hostname && isSameOrSubdomain(hostname, companyDomain));
  };
  return [...pages.filter(onDomain), ...pages.filter((page) => !onDomain(page))];
}

export function createSearchCompanyTool(context: ResearchContext, subject: CompanySearchSubject) {
  return tool({
    description:
      "Search company profiles for the company named in the signup. Results on the company's own domain are listed first; other companies with a similar name may follow.",
    inputSchema,
    outputSchema: toolOutputSchema,
    execute: (input) =>
      withToolLog(context, "searchCompany", input, () =>
        runSearch(
          context,
          buildCompanyQuery(subject, input),
          { category: "company", highlightQuery: `${subject.companyName} what the company does, size, industry` },
          (pages) => prioritizeCompanyDomain(pages, subject.companyDomain),
        ),
      ),
  });
}
