"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resendLeadNotification, type ResendActionResult } from "@/app/(dashboard)/leads/[id]/actions";
import { Button } from "@/components/ui/button";
import type { NotificationStatus } from "@/lib/leads/repository";

type FailureReason = Extract<ResendActionResult, { ok: false }>["reason"];

const messages: Record<FailureReason, string> = {
  unauthorized: "You're not allowed to do that. Sign in again and retry.",
  invalid: "That request wasn't valid.",
  not_found: "There is no alert to send for this lead.",
  not_resendable: "This alert has already been dealt with.",
  run_active: "A run is sending this alert right now. Check again in a minute.",
  trigger_failed: "Trigger.dev couldn't be reached. Try again in a minute.",
};

export function ResendNotification({ signupId, status }: { signupId: string; status: NotificationStatus }) {
  const router = useRouter();
  const [isRunning, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  const send = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await resendLeadNotification(signupId);
      if (result.ok) router.refresh();
      else setMessage(messages[result.reason]);
    });
  };

  return (
    <div className="mt-3 grid gap-2">
      {status === "sending" ? (
        <p className="text-xs text-muted-foreground">
          If this has said Sending for more than a minute, the run may have ended without recording the result. Sending
          again can post the alert twice.
        </p>
      ) : null}
      <Button size="sm" variant="outline" className="justify-self-start" disabled={isRunning} onClick={send}>
        {status === "pending" ? "Send now" : "Send again"}
      </Button>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
