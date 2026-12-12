import { AbortTaskRunError, logger, metadata, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { personResearchLimits } from "@/config/research";
import { PermanentError } from "@/lib/ai/client";
import {
  personExtractionInstructions,
  personExtractionPrompt,
  personResearchInstructions,
  personResearchPrompt,
} from "@/lib/ai/prompts";
import { runResearch } from "@/lib/ai/run-research";
import { personExtractionParts, personExtractionSchema } from "@/lib/ai/schemas";
import { createGetPageContentsTool } from "@/lib/ai/tools/get-page-contents";
import { createSearchPersonTool } from "@/lib/ai/tools/search-person";
import { createSearchWebTool } from "@/lib/ai/tools/search-web";
import { emptyPersonResearch, resolvePersonResearch } from "@/lib/leads/research";
import { researchLimit, researchRetry } from "./concurrency";

// The research tasks are not given the email address: research only needs to
// know whether it was a work address and which domain it was on.
const payloadSchema = z.object({
  signupId: z.uuid(),
  fullName: z.string().min(1),
  companyName: z.string().min(1),
  companyDomain: z.string().nullable(),
  usesPersonalEmail: z.boolean(),
  useCase: z.string(),
});

export const researchPerson = schemaTask({
  id: "research-person",
  schema: payloadSchema,
  concurrency: researchLimit,
  maxDuration: 300,
  retry: researchRetry,
  run: async (payload) => {
    const subject = {
      fullName: payload.fullName,
      companyName: payload.companyName,
      companyDomain: payload.companyDomain,
    };
    const promptInput = { ...subject, usesPersonalEmail: payload.usesPersonalEmail, useCase: payload.useCase };

    try {
      const result = await runResearch({
        limits: personResearchLimits,
        companyDomain: payload.companyDomain,
        tools: (context) => ({
          searchPerson: createSearchPersonTool(context, subject),
          searchWeb: createSearchWebTool(context),
          getPageContents: createGetPageContentsTool(context),
        }),
        gather: {
          instructions: personResearchInstructions(personResearchLimits),
          prompt: personResearchPrompt(promptInput),
        },
        extract: {
          instructions: personExtractionInstructions(),
          schema: personExtractionSchema,
          parts: personExtractionParts,
          prompt: (sources, notes) => personExtractionPrompt(promptInput, sources, notes),
        },
        resolve: (extraction, registry) => resolvePersonResearch(extraction, registry, subject),
        empty: emptyPersonResearch,
        onStep: ({ stepNumber, toolNames }) => {
          metadata.set("step", stepNumber + 1);
          logger.info("agent step finished", { step: stepNumber + 1, tools: toolNames });
        },
        onToolResult: (event) => logger.info("research tool call", event),
      });

      logger.info("person research finished", {
        identity: result.research.identity.status,
        signals: result.research.identity.signals,
        sources: result.research.sources.length,
        usage: result.usage,
      });
      return result;
    } catch (error) {
      // a bad key, no credits or a refusal: retrying spends money for the same answer
      if (error instanceof PermanentError) throw new AbortTaskRunError(error.message);
      throw error;
    }
  },
});
