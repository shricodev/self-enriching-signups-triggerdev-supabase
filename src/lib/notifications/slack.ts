import type { Confidence } from "@/lib/ai/schemas";

// Slack Incoming Webhooks: one POST, a plain-text "ok" back, no message id and
// no idempotency key. Everything here is pure so it can be tested without Slack.

export type SalesAlert = {
  fullName: string;
  companyName: string;
  // only passed when the research verified it
  jobTitle: string | null;
  // null when the evidence was too thin to score and a person approved the lead anyway
  fitScore: number | null;
  // true when the agent asked for a review and a person approved the lead
  reviewed: boolean;
  confidence: Confidence;
  reasoning: string;
  buyingSignals: string[];
  recommendedNextStep: string;
  leadUrl: string;
};

// The only three characters Slack treats specially in text. Everything that
// reaches these messages came from a form or from the web.
export function escapeSlackText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function plain(text: string, max: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length <= max ? singleLine : `${singleLine.slice(0, max - 1).trimEnd()}…`;
}

// For mrkdwn fields: truncate first so an entity is never cut in half.
function clean(text: string, max: number): string {
  return escapeSlackText(plain(text, max));
}

// verbatim stops Slack from turning bare URLs, #channels and @mentions in the
// text into links. Everything here came from a form or from the web, and a
// company called "evil.example" should not become a clickable link in the
// sales channel. Formatting we write ourselves (*bold*) still works.
const mrkdwn = (text: string) => ({ type: "mrkdwn", text, verbatim: true });

const confidenceLabel: Record<Confidence, string> = { high: "High", medium: "Medium", low: "Low" };

export function buildSalesAlert(alert: SalesAlert) {
  const name = clean(alert.fullName, 80);
  const company = clean(alert.companyName, 80);
  const role = alert.jobTitle ? clean(alert.jobTitle, 120) : "Not verified";
  const signals = alert.buyingSignals.slice(0, 5).map((signal) => `• ${clean(signal, 240)}`);

  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      // plain_text is not parsed as markup, but still has a 150 character limit
      text: { type: "plain_text", text: plain(`Hot lead: ${alert.fullName} at ${alert.companyName}`, 150), emoji: false },
    },
    {
      type: "section",
      fields: [
        mrkdwn(`*Name*\n${name}`),
        mrkdwn(`*Company*\n${company}`),
        mrkdwn(`*Role*\n${role}`),
        mrkdwn(`*Fit score*\n${alert.fitScore === null ? "Not scored" : `${alert.fitScore} / 100`}`),
        mrkdwn(`*Research confidence*\n${confidenceLabel[alert.confidence]}`),
        ...(alert.reviewed ? [mrkdwn("*Reviewed*\nApproved by a person")] : []),
      ],
    },
    {
      type: "section",
      text: mrkdwn(`*Why this lead qualifies*\n${clean(alert.reasoning, 1200)}`),
    },
  ];

  if (signals.length > 0) {
    blocks.push({
      type: "section",
      text: mrkdwn(`*Buying signals*\n${signals.join("\n")}`),
    });
  }

  blocks.push(
    {
      type: "section",
      text: mrkdwn(`*Recommended next step*\n${clean(alert.recommendedNextStep, 600)}`),
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Open lead", emoji: false },
          url: alert.leadUrl,
        },
      ],
    },
  );

  return {
    // shown in notifications and read by screen readers
    text: `Hot lead: ${name} at ${company} (${alert.fitScore === null ? "approved in review" : `fit score ${alert.fitScore}`})`,
    blocks,
  };
}

export type ReviewRequest = {
  fullName: string;
  companyName: string;
  fitScore: number | null;
  // why the agent didn't classify the lead itself
  reasons: string[];
  leadUrl: string;
};

// Sent when the agent finishes on needs_review. It only points at the lead
// page: the decision is made there, by a signed-in admin.
export function buildReviewRequest(request: ReviewRequest) {
  const name = clean(request.fullName, 80);
  const company = clean(request.companyName, 80);
  const reasons = request.reasons.slice(0, 5).map((reason) => `• ${clean(reason, 240)}`);

  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      text: { type: "plain_text", text: plain(`Needs review: ${request.fullName} at ${request.companyName}`, 150), emoji: false },
    },
    {
      type: "section",
      fields: [
        mrkdwn(`*Name*\n${name}`),
        mrkdwn(`*Company*\n${company}`),
        mrkdwn(`*Fit score*\n${request.fitScore === null ? "Not scored" : `${request.fitScore} / 100`}`),
      ],
    },
  ];

  if (reasons.length > 0) {
    blocks.push({
      type: "section",
      text: mrkdwn(`*Why the agent is asking*\n${reasons.join("\n")}`),
    });
  }

  blocks.push({
    type: "actions",
    elements: [
      {
        type: "button",
        text: { type: "plain_text", text: "Review lead", emoji: false },
        url: request.leadUrl,
      },
    ],
  });

  return {
    text: `Needs review: ${name} at ${company}`,
    blocks,
  };
}

export type SlackDeliveryResult =
  | { status: "sent" }
  // worth trying again: rate limited, Slack having a bad moment
  | { status: "retryable"; error: string; retryAfterSeconds?: number }
  // trying again will not help: bad payload, webhook revoked, channel gone
  | { status: "permanent"; error: string };

export function classifySlackResponse(
  status: number,
  body: string,
  retryAfter: string | null = null,
): SlackDeliveryResult {
  if (status === 200) return { status: "sent" };

  // error bodies are short codes like "invalid_payload"; never echo more than that
  const code = body.trim().slice(0, 80) || "no response body";
  const error = `slack responded ${status}: ${code}`;

  if (status === 429) {
    const seconds = Number(retryAfter);
    return {
      status: "retryable",
      error,
      ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: seconds } : {}),
    };
  }
  if (status >= 500) return { status: "retryable", error };
  return { status: "permanent", error };
}

export async function sendSlackMessage(webhookUrl: string, message: unknown): Promise<SlackDeliveryResult> {
  let response: Response;
  try {
    response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    // a successful slack delivery can still be followed by a network error, so
    // this may or may not have been posted. retrying risks a duplicate; not
    // retrying risks a missed hot lead, which is worse.
    const reason = error instanceof Error ? error.name : "unknown error";
    return { status: "retryable", error: `request to slack failed: ${reason}` };
  }

  return classifySlackResponse(response.status, await response.text(), response.headers.get("retry-after"));
}
