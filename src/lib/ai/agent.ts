import { generateText, isStepCount, Output, type LanguageModel, type ToolSet } from "ai";
import type { z } from "zod";
import { assertNotRefused, getTelemetry, toModelError } from "@/lib/ai/client";

// Research runs as two model calls instead of one.
//
// gatherSources is the agent: it decides what to search for and when to stop,
// inside the limits the tools enforce. Its only lasting output is the set of
// sources it collected.
//
// extractFindings then reads those sources and fills in a schema. Keeping the
// two apart means the extraction always sees the complete text of every
// source, a run that hits the step limit mid-search still produces a result,
// and structured output never has to share a call with tool use.

export type ModelUsage = { inputTokens: number; outputTokens: number; steps: number };

type Usage = { inputTokens: number | undefined; outputTokens: number | undefined };

const toUsage = (usage: Usage, steps: number): ModelUsage => ({
  inputTokens: usage.inputTokens ?? 0,
  outputTokens: usage.outputTokens ?? 0,
  steps,
});

export const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  steps: a.steps + b.steps,
});

export async function gatherSources(options: {
  model: LanguageModel;
  instructions: string;
  prompt: string;
  tools: ToolSet;
  maxSteps: number;
  onStep?: (step: { stepNumber: number; toolNames: string[] }) => void;
}): Promise<{ notes: string; usage: ModelUsage }> {
  try {
    const result = await generateText({
      model: options.model,
      instructions: options.instructions,
      prompt: options.prompt,
      tools: options.tools,
      // the model chooses when to search; current Claude models reject a forced tool choice anyway
      toolChoice: "auto",
      stopWhen: isStepCount(options.maxSteps),
      telemetry: getTelemetry("gather-sources"),
      onStepEnd: (step) =>
        options.onStep?.({
          stepNumber: step.stepNumber,
          toolNames: step.toolCalls.map((call) => call.toolName),
        }),
    });
    assertNotRefused(result.finishReason, result.rawFinishReason);
    // when the step limit cuts the loop off mid-search there is no closing
    // text, which is fine: the sources are what the next call needs
    return { notes: result.text.trim(), usage: toUsage(result.totalUsage, result.steps.length) };
  } catch (error) {
    throw toModelError(error);
  }
}

export async function extractFindings<T extends z.ZodType>(options: {
  model: LanguageModel;
  instructions: string;
  prompt: string;
  schema: T;
  // names the call in the trace
  functionId?: string;
}): Promise<{ output: z.infer<T>; usage: ModelUsage }> {
  try {
    const result = await generateText({
      model: options.model,
      instructions: options.instructions,
      prompt: options.prompt,
      output: Output.object({ schema: options.schema }),
      telemetry: getTelemetry(options.functionId ?? "extract-findings"),
    });
    assertNotRefused(result.finishReason, result.rawFinishReason);
    return { output: result.output as z.infer<T>, usage: toUsage(result.totalUsage, result.steps.length) };
  } catch (error) {
    throw toModelError(error);
  }
}
