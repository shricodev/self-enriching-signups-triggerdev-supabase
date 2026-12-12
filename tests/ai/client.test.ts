import { APICallError, NoObjectGeneratedError } from "ai";
import { describe, expect, it } from "vitest";
import { assertNotRefused, PermanentError, toModelError } from "@/lib/ai/client";

const apiError = (statusCode: number | undefined) =>
  new APICallError({
    message: "provider said: the prompt contained Ada Lovelace <ada@example.com>",
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: { prompt: "secret prompt" },
    statusCode,
    responseBody: '{"error":"details that echo the request"}',
  });

describe("toModelError", () => {
  it.each([400, 401, 403, 404, 413, 422])("treats %i as permanent", (status) => {
    const error = toModelError(apiError(status));
    expect(error).toBeInstanceOf(PermanentError);
    expect(error.message).toBe(`anthropic responded ${status}`);
  });

  it.each([408, 409, 429, 500, 503, 529])("treats %i as worth retrying", (status) => {
    const error = toModelError(apiError(status));
    expect(error).not.toBeInstanceOf(PermanentError);
    expect(error.message).toBe(`anthropic responded ${status}`);
  });

  it("treats a response without a status as worth retrying", () => {
    expect(toModelError(apiError(undefined))).not.toBeInstanceOf(PermanentError);
  });

  it("never passes on the provider's message or the request body", () => {
    const message = toModelError(apiError(400)).message;
    expect(message).not.toContain("Ada");
    expect(message).not.toContain("secret");
  });

  it("retries output that did not match the schema", () => {
    const error = toModelError(
      new NoObjectGeneratedError({
        message: "could not parse",
        text: "{ not json",
        response: { id: "r", timestamp: new Date(), modelId: "m" },
        usage: {} as never,
        finishReason: "stop",
      }),
    );
    expect(error).not.toBeInstanceOf(PermanentError);
    expect(error.message).toBe("model output did not match the expected schema");
  });

  it("keeps a permanent error permanent", () => {
    const original = new PermanentError("the model declined this request");
    expect(toModelError(original)).toBe(original);
  });

  it("reduces unknown errors to their name", () => {
    expect(toModelError(new TypeError("fetch failed for https://user:pass@host")).message).toBe("model call failed: TypeError");
    expect(toModelError("boom").message).toBe("model call failed: unknown error");
  });
});

describe("assertNotRefused", () => {
  it("passes normal finishes", () => {
    expect(() => assertNotRefused("stop", "end_turn")).not.toThrow();
    expect(() => assertNotRefused("tool-calls", "tool_use")).not.toThrow();
  });

  it("turns a refusal into a permanent error", () => {
    expect(() => assertNotRefused("content-filter", "refusal")).toThrow(PermanentError);
    expect(() => assertNotRefused("other", "refusal")).toThrow(PermanentError);
  });
});
