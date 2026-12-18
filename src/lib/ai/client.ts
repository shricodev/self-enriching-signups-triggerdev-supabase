import { createAnthropic } from "@ai-sdk/anthropic";
import { OpenTelemetry } from "@ai-sdk/otel";
import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError, registerTelemetry } from "ai";
import { getAiEnv } from "@/lib/env";

export function getModel() {
  const env = getAiEnv();
  const anthropic = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
  return { model: anthropic(env.ANTHROPIC_MODEL), modelId: env.ANTHROPIC_MODEL };
}

let telemetryRegistered = false;

// Makes every model and tool call a span in the run's trace on Trigger.dev.
// Prompts and outputs contain the signup's name and company, so their content
// is only recorded when AI_TRACE_CONTENT is on.
export function getTelemetry(functionId: string) {
  if (!telemetryRegistered) {
    registerTelemetry(new OpenTelemetry());
    telemetryRegistered = true;
  }
  const recordContent = getAiEnv().AI_TRACE_CONTENT;
  return { isEnabled: true, functionId, recordInputs: recordContent, recordOutputs: recordContent };
}

// Thrown for failures that another attempt cannot fix. The tasks turn it into
// an AbortTaskRunError so Trigger.dev doesn't spend retries on it.
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentError";
  }
}

// Turns whatever the AI SDK threw into a short message that is safe to store
// and show, and decides whether trying again could help. Provider error bodies
// can echo the prompt, which contains the signup, so they are never passed on.
export function toModelError(error: unknown): Error {
  if (error instanceof PermanentError) return error;

  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    const type = providerErrorType(error.responseBody);
    const message = `anthropic responded ${status ?? "with no status"}${type ? ` (${type})` : ""}`;
    // 408, 409, 429 and 5xx are worth another attempt; other 4xx never succeed as sent
    const retryable = status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;
    return retryable ? new Error(message) : new PermanentError(message);
  }

  if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
    return new Error("model output did not match the expected schema");
  }

  const name = error instanceof Error ? error.name : "unknown error";
  return new Error(`model call failed: ${name}`);
}

// The error type only (invalid_request_error, overloaded_error, ...), which
// says what kind of failure it was without repeating anything from the request.
function providerErrorType(body: string | undefined): string | null {
  if (!body) return null;
  try {
    const type: unknown = (JSON.parse(body) as { error?: { type?: unknown } }).error?.type;
    return typeof type === "string" && /^[a-z_]{1,40}$/.test(type) ? type : null;
  } catch {
    return null;
  }
}

// Claude declining to answer comes back as a normal response, not an error.
export function assertNotRefused(finishReason: string, rawFinishReason: string | undefined): void {
  if (finishReason === "content-filter" || rawFinishReason === "refusal") {
    throw new PermanentError("the model declined this request");
  }
}
