import { tool } from "ai";
import { z } from "zod";
import { runSearch, toolOutputSchema, withToolLog, type ResearchContext } from "@/lib/ai/research-context";

export type PersonSearchSubject = { fullName: string; companyName: string };

const inputSchema = z.object({
  includeCompany: z.boolean().describe("Add the company the person gave to the query. Turn off to widen the search."),
  keywords: z
    .string()
    .max(80)
    .nullable()
    .describe("Optional extra terms, e.g. a job title or a product area. No names of other people."),
});

export function buildPersonQuery(subject: PersonSearchSubject, input: z.infer<typeof inputSchema>): string {
  return [subject.fullName, input.includeCompany ? subject.companyName : null, input.keywords]
    .map((part) => part?.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
}

// The name is fixed to the person who signed up. The model chooses how to
// narrow the search, not whom to look up, so nothing it reads on a web page
// can point the people index at somebody else.
export function createSearchPersonTool(context: ResearchContext, subject: PersonSearchSubject) {
  return tool({
    description:
      "Search professional profiles for the person who signed up. Returns candidate profiles; several different people can share a name.",
    inputSchema,
    outputSchema: toolOutputSchema,
    execute: (input) =>
      withToolLog(context, "searchPerson", input, () =>
        runSearch(context, buildPersonQuery(subject, input), {
          category: "people",
          highlightQuery: `${subject.fullName} current role and employer`,
        }),
      ),
  });
}
