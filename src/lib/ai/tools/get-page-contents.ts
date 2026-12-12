import { tool } from "ai";
import { z } from "zod";
import { runContentRetrieval, toolOutputSchema, withToolLog, type ResearchContext } from "@/lib/ai/research-context";
import { getHostname, isSameOrSubdomain, normalizeWebsite } from "@/lib/leads/email";
import type { SourceRegistry } from "@/lib/leads/evidence";

const inputSchema = z.object({
  targets: z
    .array(z.string().max(500))
    .min(1)
    .max(3)
    .describe("Source ids from earlier results (e.g. s4), or full URLs on the company's own domain."),
});

// Decides what may be fetched. A source id maps to a URL a search already
// returned. A raw URL is only accepted on the company's own domain, so text on
// a retrieved page can't steer the agent into fetching arbitrary addresses.
export function resolveFetchTargets(
  targets: string[],
  registry: SourceRegistry,
  companyDomain: string | null,
): { urls: string[]; rejected: string[] } {
  const urls = new Set<string>();
  const rejected: string[] = [];

  for (const raw of targets) {
    const target = raw.trim();
    const source = registry.get(target);
    if (source) {
      urls.add(source.url);
      continue;
    }

    const hostname = getHostname(target);
    const allowed =
      /^https:\/\//i.test(target) &&
      // same checks the signup form applies: no IP addresses, ports, credentials or internal names
      normalizeWebsite(target) !== null &&
      hostname !== null &&
      companyDomain !== null &&
      isSameOrSubdomain(hostname, companyDomain);

    if (allowed) urls.add(target);
    else rejected.push(target.slice(0, 80));
  }

  return { urls: [...urls], rejected };
}

export function createGetPageContentsTool(context: ResearchContext) {
  return tool({
    description:
      "Fetch more of a page when a search excerpt is too short to answer the question. Only works for sources already returned by a search, or pages on the company's own domain.",
    inputSchema,
    outputSchema: toolOutputSchema,
    execute: ({ targets }) => {
      const { urls, rejected } = resolveFetchTargets(targets, context.registry, context.companyDomain);
      return withToolLog(context, "getPageContents", { urls, rejected }, () =>
        runContentRetrieval(context, urls, rejected),
      );
    },
  });
}
