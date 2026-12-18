import { extractFindings, type ModelUsage } from "@/lib/ai/agent";
import { getModel } from "@/lib/ai/client";
import { qualificationInstructions, qualificationPrompt } from "@/lib/ai/prompts";
import {
  qualificationExtractionSchema,
  type CompanyResearch,
  type PersonResearch,
  type QualificationExtraction,
} from "@/lib/ai/schemas";

// The model judges each criterion and explains itself. It is never asked for
// the overall score; that is calculated from its four answers in scoring.ts.
export async function evaluateFit(input: {
  useCase: string;
  person: PersonResearch | null;
  company: CompanyResearch | null;
}): Promise<{ extraction: QualificationExtraction; usage: ModelUsage; modelId: string }> {
  const { model, modelId } = getModel();
  const { output, usage } = await extractFindings({
    model,
    instructions: qualificationInstructions(),
    prompt: qualificationPrompt(input),
    schema: qualificationExtractionSchema,
    functionId: "evaluate-fit",
  });
  return { extraction: output, usage, modelId };
}
