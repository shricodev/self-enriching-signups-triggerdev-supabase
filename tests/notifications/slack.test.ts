import { describe, expect, it } from "vitest";
import {
  buildReviewRequest,
  buildSalesAlert,
  classifySlackResponse,
  escapeSlackText,
  type SalesAlert,
} from "@/lib/notifications/slack";

const alert: SalesAlert = {
  fullName: "Ada Lovelace",
  companyName: "Example Co",
  jobTitle: "CTO",
  fitScore: 93,
  reviewed: false,
  confidence: "high",
  reasoning: "A SaaS company in range with a technical buyer and a stated need.",
  buyingSignals: ["Hiring a backend engineer for background jobs"],
  recommendedNextStep: "Offer a technical walkthrough.",
  leadUrl: "https://app.example.com/leads/4f6b2c1e-8a3d-4b7e-9c2f-1d5e6a7b8c9d",
};

const textOf = (value: unknown) => JSON.stringify(value);

describe("escapeSlackText", () => {
  it("escapes the three characters Slack treats as markup", () => {
    expect(escapeSlackText("R&D <team> > all")).toBe("R&amp;D &lt;team&gt; &gt; all");
  });

  it("escapes ampersands first so entities are not double-escaped wrongly", () => {
    expect(escapeSlackText("<")).toBe("&lt;");
    expect(escapeSlackText("&lt;")).toBe("&amp;lt;");
  });
});

describe("buildSalesAlert", () => {
  it("includes everything sales needs", () => {
    const message = buildSalesAlert(alert);
    const text = textOf(message);
    for (const expected of ["Ada Lovelace", "Example Co", "CTO", "93 / 100", "High", alert.reasoning, alert.buyingSignals[0], alert.recommendedNextStep, alert.leadUrl]) {
      expect(text).toContain(expected);
    }
    expect(message.text).toBe("Hot lead: Ada Lovelace at Example Co (fit score 93)");
  });

  it("says so when the role was not verified", () => {
    expect(textOf(buildSalesAlert({ ...alert, jobTitle: null }))).toContain("Not verified");
  });

  it("neutralises mentions and links smuggled in through research or the form", () => {
    const message = buildSalesAlert({
      ...alert,
      companyName: "<!channel> Evil & Co",
      reasoning: "See <https://phish.test|our pricing> now <@U123>",
      buyingSignals: ["<!here> urgent"],
    });
    const text = textOf(message.blocks.filter((block) => block.type !== "header"));
    expect(text).not.toContain("<!channel>");
    expect(text).not.toContain("<!here>");
    expect(text).not.toContain("<https://phish.test|");
    expect(text).not.toContain("<@U123>");
    expect(text).toContain("&lt;!channel&gt; Evil &amp; Co");
    expect(message.text).toContain("&lt;!channel&gt;");
  });

  it("flattens newlines so a field cannot inject its own markdown blocks", () => {
    const message = buildSalesAlert({ ...alert, reasoning: "line one\n\n*Fit score*\n0 / 100" });
    const section = message.blocks[2] as { text: { text: string } };
    expect(section.text.text).toBe("*Why this lead qualifies*\nline one *Fit score* 0 / 100");
  });

  it("stays inside Slack's block limits for very long text", () => {
    const long = "x".repeat(10_000);
    const message = buildSalesAlert({
      ...alert,
      fullName: long,
      companyName: long,
      jobTitle: long,
      reasoning: long,
      recommendedNextStep: long,
      buyingSignals: Array.from({ length: 20 }, () => long),
    });

    const header = message.blocks[0] as { text: { text: string } };
    expect(header.text.text.length).toBeLessThanOrEqual(150);

    for (const block of message.blocks) {
      const section = block as { text?: { text: string }; fields?: { text: string }[] };
      if (block.type === "section" && section.text) expect(section.text.text.length).toBeLessThanOrEqual(3000);
      for (const field of section.fields ?? []) expect(field.text.length).toBeLessThanOrEqual(2000);
    }
    expect(message.blocks.length).toBeLessThanOrEqual(50);
  });

  it("leaves the signals section out when there are none", () => {
    expect(textOf(buildSalesAlert({ ...alert, buyingSignals: [] }))).not.toContain("Buying signals");
  });
});

describe("classifySlackResponse", () => {
  it("treats 200 as sent", () => {
    expect(classifySlackResponse(200, "ok")).toEqual({ status: "sent" });
  });

  it.each([
    [400, "invalid_payload"],
    [403, "action_prohibited"],
    [404, "channel_not_found"],
    [410, "channel_is_archived"],
  ])("treats %i %s as permanent", (status, body) => {
    expect(classifySlackResponse(status, body)).toEqual({
      status: "permanent",
      error: `slack responded ${status}: ${body}`,
    });
  });

  it("retries a rate limit and passes on Retry-After", () => {
    expect(classifySlackResponse(429, "", "30")).toEqual({
      status: "retryable",
      error: "slack responded 429: no response body",
      retryAfterSeconds: 30,
    });
    expect(classifySlackResponse(429, "rate_limited", null)).toEqual({
      status: "retryable",
      error: "slack responded 429: rate_limited",
    });
  });

  it("retries server errors", () => {
    expect(classifySlackResponse(500, "rollup_error").status).toBe("retryable");
    expect(classifySlackResponse(503, "").status).toBe("retryable");
  });

  it("does not copy a long response body into the stored error", () => {
    const result = classifySlackResponse(400, "x".repeat(5000));
    expect(result.status).toBe("permanent");
    if (result.status === "permanent") expect(result.error.length).toBeLessThan(120);
  });

  it("tells slack not to turn text from the form or the web into links", () => {
    const message = buildSalesAlert({
      fullName: "Ada Lovelace",
      companyName: "evil.example",
      jobTitle: "CTO",
      fitScore: 90,
      reviewed: false,
      confidence: "high",
      reasoning: "See https://evil.example/login and ask @channel",
      buyingSignals: ["Mentions #general"],
      recommendedNextStep: "Call them",
      leadUrl: "https://app.example/leads/1",
    });

    const texts: { type: string; verbatim?: boolean }[] = [];
    const collect = (value: unknown) => {
      if (Array.isArray(value)) return value.forEach(collect);
      if (value === null || typeof value !== "object") return;
      const node = value as Record<string, unknown>;
      if (node.type === "mrkdwn") texts.push(node as { type: string; verbatim?: boolean });
      Object.values(node).forEach(collect);
    };
    collect(message.blocks);

    expect(texts.length).toBeGreaterThan(5);
    expect(texts.every((text) => text.verbatim === true)).toBe(true);
  });
});

describe("a lead approved in review", () => {
  it("says a person approved it, and copes with a lead that was never scored", () => {
    const message = buildSalesAlert({ ...alert, fitScore: null, reviewed: true });
    const body = textOf(message);

    expect(body).toContain("Approved by a person");
    expect(body).toContain("Not scored");
    expect(message.text).toBe("Hot lead: Ada Lovelace at Example Co (approved in review)");
  });

  it("leaves the review line out of an alert the agent sent on its own", () => {
    expect(textOf(buildSalesAlert(alert))).not.toContain("Approved by a person");
  });
});

describe("buildReviewRequest", () => {
  const request = {
    fullName: "Ada Lovelace",
    companyName: "R&D <Labs>",
    fitScore: null,
    reasons: ["Only 45% of the scoring criteria are backed by evidence."],
    leadUrl: "https://app.example.com/leads/4f6b2c1e-8a3d-4b7e-9c2f-1d5e6a7b8c9d",
  };

  it("gives the reasons and a link to the lead, and nothing to decide with in slack", () => {
    const message = buildReviewRequest(request);
    const body = textOf(message);

    expect(message.text).toBe("Needs review: Ada Lovelace at R&amp;D &lt;Labs&gt;");
    expect(body).toContain("Only 45% of the scoring criteria are backed by evidence.");
    expect(body).toContain("Not scored");
    expect(body).toContain(request.leadUrl);
    // one button, and it is a link: the decision needs a signed-in admin
    expect(body.match(/"type":"button"/g)).toHaveLength(1);
  });

  it("leaves the reasons block out when there are none", () => {
    expect(textOf(buildReviewRequest({ ...request, reasons: [] }))).not.toContain("Why the agent is asking");
  });
});
