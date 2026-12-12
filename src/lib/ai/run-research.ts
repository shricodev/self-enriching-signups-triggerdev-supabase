import type { ToolSet } from "ai";
import type { z } from "zod";
import type { ResearchLimits } from "@/config/research";
import { extractFindings, gatherSources, addUsage } from "@/lib/ai/agent";
import { getModel, PermanentError } from "@/lib/ai/client";
import { ResearchBudget, type ResearchContext } from "@/lib/ai/research-context";
import type { ResearchUsage } from "@/lib/ai/schemas";
import { getExaEnv } from "@/lib/env";
import { createExaClient } from "@/lib/exa/client";
import { SourceRegistry, type Source } from "@/lib/leads/evidence";

type ResearchOptions<TSchema extends z.ZodType, TResult> = {
  limits: ResearchLimits;
  companyDomain: string | null;
  tools: (context: ResearchContext) => ToolSet;
  gather: { instructions: string; prompt: string };
  extract: {
    instructions: string;
    schema: TSchema;
    // the schema split into pieces small enough for one request each
    parts: z.ZodType[];
    prompt: (sources: Source[], notes: string) => string;
  };
  // turns the model's output into the stored result, checking every citation
  resolve: (extraction: z.infer<TSchema>, registry: SourceRegistry) => TResult;
  // the result when the searches found nothing at all
  empty: (registry: SourceRegistry, reasoning: string) => TResult;
  onStep?: (step: { stepNumber: number; toolNames: string[] }) => void;
  onToolResult?: ResearchContext["onToolResult"];
};

// One research task from start to finish. Shared by person and company
// research, which differ only in tools, prompts, schema and how the result is
// checked.
export async function runResearch<TSchema extends z.ZodType, TResult>(
  options: ResearchOptions<TSchema, TResult>,
): Promise<{ research: TResult; usage: ResearchUsage }> {
  const { model } = getModel();
  const registry = new SourceRegistry(options.companyDomain);
  const context: ResearchContext = {
    exa: createExaClient(getExaEnv().EXA_API_KEY),
    registry,
    budget: new ResearchBudget(options.limits),
    limits: options.limits,
    companyDomain: options.companyDomain,
    usage: { searches: 0, contentRetrievals: 0, exaCostDollars: 0 },
    failures: { fatal: null, transient: null },
    onToolResult: options.onToolResult,
  };

  const gathered = await gatherSources({
    model,
    instructions: options.gather.instructions,
    prompt: options.gather.prompt,
    tools: options.tools(context),
    maxSteps: options.limits.maxSteps,
    onStep: options.onStep,
  });

  const usage = (modelUsage = gathered.usage): ResearchUsage => ({
    ...modelUsage,
    searches: context.usage.searches,
    contentRetrievals: context.usage.contentRetrievals,
    exaCostDollars: Math.round(context.usage.exaCostDollars * 10_000) / 10_000,
  });

  // a bad key or exhausted credits won't be fixed by another attempt
  if (context.failures.fatal) throw new PermanentError(context.failures.fatal);

  const sources = registry.list();
  if (sources.length === 0) {
    // nothing came back because the provider was struggling: worth a retry
    if (context.failures.transient) throw new Error(context.failures.transient);
    return { research: options.empty(registry, "The searches returned no results."), usage: usage() };
  }

  const prompt = options.extract.prompt(sources, gathered.notes);
  const parts = await Promise.all(
    options.extract.parts.map((schema) =>
      extractFindings({ model, instructions: options.extract.instructions, prompt, schema }),
    ),
  );
  // the parts don't overlap, and together they must add up to the whole schema
  const extraction = options.extract.schema.parse(Object.assign({}, ...parts.map((part) => part.output)));

  return {
    research: options.resolve(extraction, registry),
    usage: usage(parts.reduce((total, part) => addUsage(total, part.usage), gathered.usage)),
  };
}
