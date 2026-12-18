"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { submitLeadReview, type ReviewActionResult } from "@/app/(dashboard)/leads/[id]/actions";
import { Button } from "@/components/ui/button";
import type { ReviewDecision } from "@/lib/leads/repository";

type FailureReason = Extract<ReviewActionResult, { ok: false }>["reason"];

const messages: Record<FailureReason, string> = {
  unauthorized: "You're not allowed to do that. Sign in again and retry.",
  invalid: "That request wasn't valid.",
  not_found: "There is no open review for this lead.",
  already_decided: "Someone has already reviewed this lead.",
  expired: "This review has expired. Re-run the lead from scratch to open a new one.",
  changed: "This lead was enriched again after you opened the page. Refresh and take another look.",
};

export function ReviewControls({ signupId, version, attempt }: { signupId: string; version: number; attempt: number }) {
  const router = useRouter();
  const [isRunning, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "error" | "note"; text: string } | null>(null);

  const decide = (decision: ReviewDecision) => {
    setMessage(null);
    startTransition(async () => {
      const result = await submitLeadReview({ signupId, version, attempt, decision });
      if (!result.ok) {
        setMessage({ tone: "error", text: messages[result.reason] });
        return;
      }
      if (!result.resumed) {
        setMessage({
          tone: "note",
          text: "Your decision is saved, but Trigger.dev couldn't be reached to resume the run. It picks the decision up when the review times out.",
        });
      }
      router.refresh();
    });
  };

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={isRunning} onClick={() => decide("approved")}>
          Send to sales
        </Button>
        <Button size="sm" variant="outline" disabled={isRunning} onClick={() => decide("rejected")}>
          Not a fit
        </Button>
      </div>
      {message ? (
        <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
