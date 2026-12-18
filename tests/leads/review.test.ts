import { describe, expect, it, vi } from "vitest";
import { decideReview, type ReviewDeps } from "@/lib/leads/review";
import type { ReviewDecisionResult } from "@/lib/leads/repository";

const ref = { signupId: "signup-1", version: 1, attempt: 1 };
const input = { ref, decision: "approved" as const, userId: "user-1" };

function setup(result: ReviewDecisionResult, completeToken: ReviewDeps["completeToken"] = async () => {}) {
  return {
    decide: vi.fn(async () => result),
    completeToken: vi.fn(completeToken),
  } satisfies ReviewDeps;
}

describe("decideReview", () => {
  it("saves the decision and wakes the waiting run", async () => {
    const deps = setup({ outcome: "decided", status: "approved", wait_token_id: "waitpoint_1" });

    expect(await decideReview(deps, input)).toEqual({ ok: true, decision: "approved", resumed: true });
    expect(deps.decide).toHaveBeenCalledWith(ref, "approved", "user-1");
    expect(deps.completeToken).toHaveBeenCalledWith("waitpoint_1", "approved");
  });

  it("keeps a saved decision when the run can't be woken", async () => {
    const deps = setup({ outcome: "decided", status: "rejected", wait_token_id: "waitpoint_1" }, async () => {
      throw new Error("trigger.dev unreachable");
    });

    expect(await decideReview(deps, { ...input, decision: "rejected" })).toEqual({
      ok: true,
      decision: "rejected",
      resumed: false,
    });
  });

  it.each([
    [{ outcome: "unavailable", status: "approved" }, "already_decided"],
    [{ outcome: "unavailable", status: "rejected" }, "already_decided"],
    [{ outcome: "unavailable", status: "expired" }, "expired"],
    [{ outcome: "stale" }, "changed"],
    [{ outcome: "not_found" }, "not_found"],
  ] as const)("doesn't touch the token when the database says %o", async (result, reason) => {
    const deps = setup(result);

    expect(await decideReview(deps, input)).toEqual({ ok: false, reason });
    expect(deps.completeToken).not.toHaveBeenCalled();
  });
});
