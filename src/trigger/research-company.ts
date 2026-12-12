import { AbortTaskRunError, logger, metadata, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { companyResearchLimits } from "@/config/research";
import { PermanentError } from "@/lib/ai/client";
import {
  companyExtractionInstructions,
  companyExtractionPrompt,
  companyResearchInstructions,
  companyResearchPrompt,
} from "@/lib/ai/prompts";
import { runResearch } from "@/lib/ai/run-research";
import { companyExtractionParts, companyExtractionSchema } from "@/lib/ai/schemas";
import { createGetPageContentsTool } from "@/lib/ai/tools/get-page-contents";
import { createSearchCompanyTool } from "@/lib/ai/tools/search-company";
import { createSearchWebTool } from "@/lib/ai/tools/search-web";
import { emptyCompanyResearch, resolveCompanyResearch } from "@/lib/leads/research";
import { researchLimit, researchRetry } from "./concurrency";

const payloadSchema = z.object({
  signupId: z.uuid(),
  companyName: z.string().min(1),
  companyDomain: z.string().nullable(),
  companyWebsite: z.string().nullable(),
  useCase: z.string(),
});

export const researchCompany = schemaTask({
  id: "research-company",
  schema: payloadSchema,
  concurrency: researchLimit,
  maxDuration: 300,
  retry: researchRetry,
  run: async (payload) => {
    const subject = { companyDomain: payload.companyDomain, companyWebsite: payload.companyWebsite };
    const promptInput = { ...subject, companyName: payload.companyName, useCase: payload.useCase };

    try {
      const result = await runResearch({
        limits: companyResearchLimits,
        companyDomain: payload.companyDomain,
        tools: (context) => ({
          searchCompany: createSearchCompanyTool(context, {
            companyName: payload.companyName,
            companyDomain: payload.companyDomain,
          }),
          searchWeb: createSearchWebTool(context),
          getPageContents: createGetPageContentsTool(context),
        }),
        gather: {
          instructions: companyResearchInstructions(companyResearchLimits),
          prompt: companyResearchPrompt(promptInput),
        },
        extract: {
          instructions: companyExtractionInstructions(),
          schema: companyExtractionSchema,
          parts: companyExtractionParts,
          prompt: (sources, notes) => companyExtractionPrompt(promptInput, sources, notes),
        },
        resolve: (extraction, registry) => resolveCompanyResearch(extraction, registry, subject),
        empty: (registry, reasoning) => emptyCompanyResearch(registry, subject, reasoning),
        onStep: ({ stepNumber, toolNames }) => {
          metadata.set("step", stepNumber + 1);
          logger.info("agent step finished", { step: stepNumber + 1, tools: toolNames });
        },
        onToolResult: (event) => logger.info("research tool call", event),
      });

      logger.info("company research finished", {
        match: result.research.match.status,
        sources: result.research.sources.length,
        usage: result.usage,
      });
      return result;
    } catch (error) {
      if (error instanceof PermanentError) throw new AbortTaskRunError(error.message);
      throw error;
    }
  },
});
