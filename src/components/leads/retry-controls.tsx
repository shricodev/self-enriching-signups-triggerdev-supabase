"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { retryLeadEnrichment, type RetryActionResult } from "@/app/(dashboard)/leads/[id]/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { EnrichmentStatus } from "@/lib/leads/repository";
import type { RetryMode } from "@/lib/leads/retry";

type FailureReason = Extract<RetryActionResult, { ok: false }>["reason"];

const messages: Record<Exclude<FailureReason, "run_active">, string> = {
  unauthorized: "You're not allowed to do that. Sign in again and retry.",
  invalid: "That request wasn't valid.",
  not_found: "This lead no longer exists.",
  not_resumable: "This enrichment finished, so there is nothing to resume. Re-run it from scratch instead.",
  too_soon: "This signup was queued less than a minute ago. Give the webhook a moment before starting it by hand.",
  changed: "Someone else just retried this lead.",
  trigger_failed: "The lead was queued, but Trigger.dev couldn't be reached. Try again in a minute.",
};

type Pending = { mode: RetryMode; confirm: "rerun" | "cancel" } | null;

export function RetryControls({
  signupId,
  status,
  stalled,
  hasStoredResearch,
}: {
  signupId: string;
  status: EnrichmentStatus;
  stalled: boolean;
  // a partial or failed attempt kept one branch of research that a resume can reuse
  hasStoredResearch: boolean;
}) {
  const router = useRouter();
  const [isRunning, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Pending>(null);

  const run = (mode: RetryMode, cancelActiveRun: boolean) => {
    setMessage(null);
    startTransition(async () => {
      const result = await retryLeadEnrichment({ signupId, mode, cancelActiveRun });
      if (result.ok) {
        router.refresh();
        return;
      }
      // the server found a run still working on this lead: ask before stopping it
      if (result.reason === "run_active") setDialog({ mode, confirm: "cancel" });
      else setMessage(messages[result.reason]);
    });
  };

  const canResume = status === "failed" || status === "partial";
  // with nothing stored, a failed lead's retry already researches everything again
  const canRerun = status === "completed" || status === "partial" || status === "failed";

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <div className="flex flex-wrap gap-2">
        {canResume ? (
          <Button size="sm" disabled={isRunning} onClick={() => run("resume", false)}>
            <RotateCcw aria-hidden />
            {hasStoredResearch ? "Retry failed research" : "Retry enrichment"}
          </Button>
        ) : null}
        {canRerun && (status !== "failed" || hasStoredResearch) ? (
          <Button size="sm" variant="outline" disabled={isRunning} onClick={() => setDialog({ mode: "fresh", confirm: "rerun" })}>
            Re-run from scratch
          </Button>
        ) : null}
        {status === "pending" && stalled ? (
          <Button size="sm" disabled={isRunning} onClick={() => run("resume", false)}>
            Start enrichment
          </Button>
        ) : null}
        {status === "processing" ? (
          <Button size="sm" variant="outline" disabled={isRunning} onClick={() => run("resume", false)}>
            Restart enrichment
          </Button>
        ) : null}
      </div>

      {message ? (
        <p role="alert" className="max-w-sm text-sm text-destructive sm:text-right">
          {message}
        </p>
      ) : null}

      <AlertDialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dialog?.confirm === "cancel" ? "A run is still working on this lead" : "Research this lead again from scratch?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {dialog?.confirm === "cancel"
                ? "Trigger.dev reports that the enrichment run is still active. Restarting cancels it and starts a new attempt. Research the cancelled run had in progress runs again."
                : "This starts a new enrichment version. Person and company research both run again, which uses search and model credits. The current result stays in the history."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep as is</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!dialog) return;
                const { mode, confirm } = dialog;
                setDialog(null);
                run(mode, confirm === "cancel");
              }}
            >
              {dialog?.confirm === "cancel" ? "Cancel run and restart" : "Re-run research"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
