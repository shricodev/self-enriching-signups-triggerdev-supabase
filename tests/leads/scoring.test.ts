import { describe, expect, it } from "vitest";
import { calculateFitScore, calculateResearchConfidence, classifyLead, shouldNotifySales } from "@/lib/leads/scoring";

const allKnown = { industry: 90, companySize: 80, role: 70, productNeed: 100 };

describe("calculateFitScore", () => {
  it("applies the 35 / 20 / 20 / 25 weights", () => {
    const result = calculateFitScore(allKnown);
    // 90*.35 + 80*.20 + 70*.20 + 100*.25 = 86.5
    expect(result.preliminaryScore).toBe(87);
    expect(result.score).toBe(87);
    expect(result.coverage).toBe(1);
    expect(result.contributions).toEqual({ industry: 31.5, companySize: 16, role: 14, productNeed: 25 });
  });

  it("gives 100 and 0 at the extremes", () => {
    expect(calculateFitScore({ industry: 100, companySize: 100, role: 100, productNeed: 100 }).score).toBe(100);
    expect(calculateFitScore({ industry: 0, companySize: 0, role: 0, productNeed: 0 }).score).toBe(0);
  });

  it("leaves unknown criteria out instead of counting them as zero", () => {
    const result = calculateFitScore({ ...allKnown, role: null });
    // (90*35 + 80*20 + 100*25) / 80 = 90.6
    expect(result.score).toBe(91);
    expect(result.coverage).toBe(0.8);
    expect(result.contributions.role).toBeNull();
  });

  it("scores a genuine zero as zero", () => {
    const unknownRole = calculateFitScore({ ...allKnown, role: null });
    const zeroRole = calculateFitScore({ ...allKnown, role: 0 });
    expect(zeroRole.score).toBe(73);
    expect(zeroRole.coverage).toBe(1);
    expect(unknownRole.score).toBeGreaterThan(zeroRole.score!);
  });

  it("reports coverage as the exact share of weight that is known", () => {
    expect(calculateFitScore({ industry: 50, companySize: 50, role: null, productNeed: 50 }).coverage).toBe(0.8);
    expect(calculateFitScore({ industry: 50, companySize: 50, role: null, productNeed: null }).coverage).toBe(0.55);
    expect(calculateFitScore({ industry: null, companySize: 50, role: 50, productNeed: 50 }).coverage).toBe(0.65);
  });

  it("withholds the score when too little is known, but keeps the preliminary value", () => {
    const result = calculateFitScore({ industry: 95, companySize: null, role: null, productNeed: null });
    expect(result.coverage).toBe(0.35);
    expect(result.preliminaryScore).toBe(95);
    expect(result.score).toBeNull();
  });

  it("shows a score exactly at the coverage floor", () => {
    // industry + productNeed = 60%
    const result = calculateFitScore({ industry: 80, companySize: null, role: null, productNeed: 60 });
    expect(result.coverage).toBe(0.6);
    expect(result.score).toBe(72);
  });

  it("returns nothing when nothing is known", () => {
    expect(calculateFitScore({ industry: null, companySize: null, role: null, productNeed: null })).toEqual({
      preliminaryScore: null,
      score: null,
      coverage: 0,
      contributions: { industry: null, companySize: null, role: null, productNeed: null },
    });
  });

  it("clamps criterion scores the model put out of range", () => {
    expect(calculateFitScore({ industry: 140, companySize: 100, role: 100, productNeed: 100 }).score).toBe(100);
    expect(calculateFitScore({ industry: -20, companySize: 0, role: 0, productNeed: 0 }).score).toBe(0);
  });
});

describe("calculateResearchConfidence", () => {
  const criteria = (value: "high" | "medium" | "low" | null) => ({
    industry: value,
    companySize: value,
    role: value,
    productNeed: value,
  });

  it("is high only with strong evidence and a confirmed identity", () => {
    expect(calculateResearchConfidence({ criteria: criteria("high"), identity: "confirmed", isPartial: false })).toBe("high");
  });

  it("is capped at medium when the identity is only probable", () => {
    expect(calculateResearchConfidence({ criteria: criteria("high"), identity: "probable", isPartial: false })).toBe("medium");
  });

  it("is capped at medium when the person could not be identified at all", () => {
    expect(
      calculateResearchConfidence({
        criteria: { ...criteria("high"), role: null },
        identity: "unresolved",
        isPartial: false,
      }),
    ).toBe("medium");
    expect(calculateResearchConfidence({ criteria: criteria("high"), identity: null, isPartial: false })).toBe("medium");
  });

  it("is capped at medium for a partial enrichment", () => {
    expect(calculateResearchConfidence({ criteria: criteria("high"), identity: "confirmed", isPartial: true })).toBe("medium");
  });

  it("drops as criteria go unknown", () => {
    expect(
      calculateResearchConfidence({
        criteria: { industry: "medium", companySize: null, role: null, productNeed: "medium" },
        identity: "confirmed",
        isPartial: false,
      }),
    ).toBe("low");
  });

  it("is low when everything rests on weak evidence", () => {
    expect(calculateResearchConfidence({ criteria: criteria("low"), identity: "confirmed", isPartial: false })).toBe("low");
    expect(calculateResearchConfidence({ criteria: criteria(null), identity: null, isPartial: false })).toBe("low");
  });
});

describe("classifyLead", () => {
  const base = {
    score: 85,
    coverage: 1,
    confidence: "high" as const,
    hasConflicts: false,
    isPartial: false,
    hasThirdPartyEvidence: true,
    hotThreshold: 80,
  };

  it.each([
    [100, "hot"],
    [80, "hot"],
    [79, "warm"],
    [50, "warm"],
    [49, "cold"],
    [0, "cold"],
  ])("classifies a score of %i as %s", (score, expected) => {
    expect(classifyLead({ ...base, score }).classification).toBe(expected);
  });

  it("follows a configured hot threshold", () => {
    expect(classifyLead({ ...base, score: 85, hotThreshold: 90 }).classification).toBe("warm");
    expect(classifyLead({ ...base, score: 90, hotThreshold: 90 }).classification).toBe("hot");
  });

  it("needs review when there is no score", () => {
    const result = classifyLead({ ...base, score: null, coverage: 0.35 });
    expect(result.classification).toBe("needs_review");
    expect(result.reasons[0]).toContain("35%");
  });

  it("does not let a high score with low confidence become hot", () => {
    expect(classifyLead({ ...base, score: 95, confidence: "low" }).classification).toBe("needs_review");
  });

  it("allows hot at medium confidence", () => {
    expect(classifyLead({ ...base, confidence: "medium" }).classification).toBe("hot");
  });

  it("needs review when evidence conflicts, at any score", () => {
    expect(classifyLead({ ...base, hasConflicts: true }).classification).toBe("needs_review");
    expect(classifyLead({ ...base, score: 30, hasConflicts: true }).classification).toBe("needs_review");
  });

  it("holds back a high score that lacks coverage", () => {
    const result = classifyLead({ ...base, score: 92, coverage: 0.65 });
    expect(result.classification).toBe("needs_review");
    expect(result.reasons[0]).toContain("65%");
  });

  it("allows hot at exactly the hot coverage requirement", () => {
    expect(classifyLead({ ...base, coverage: 0.8 }).classification).toBe("hot");
  });

  it("holds back a high score from a partial enrichment", () => {
    expect(classifyLead({ ...base, isPartial: true, coverage: 0.8 }).classification).toBe("needs_review");
  });

  it("holds back a high score supported only by the company's own pages", () => {
    expect(classifyLead({ ...base, hasThirdPartyEvidence: false }).classification).toBe("needs_review");
  });

  it("lists every reason a high score was held back", () => {
    const result = classifyLead({ ...base, coverage: 0.65, isPartial: true, hasThirdPartyEvidence: false });
    expect(result.reasons).toHaveLength(3);
  });

  it("still classifies warm and cold leads from partial research", () => {
    expect(classifyLead({ ...base, score: 60, isPartial: true, coverage: 0.8, confidence: "medium" }).classification).toBe("warm");
    expect(classifyLead({ ...base, score: 20, isPartial: true, coverage: 0.8, confidence: "medium" }).classification).toBe("cold");
  });
});

describe("shouldNotifySales", () => {
  it("notifies only for a hot lead from a completed enrichment", () => {
    expect(shouldNotifySales({ classification: "hot", status: "completed" })).toBe(true);
    expect(shouldNotifySales({ classification: "hot", status: "partial" })).toBe(false);
    expect(shouldNotifySales({ classification: "warm", status: "completed" })).toBe(false);
    expect(shouldNotifySales({ classification: "needs_review", status: "completed" })).toBe(false);
    expect(shouldNotifySales({ classification: "cold", status: "completed" })).toBe(false);
  });

  it("notifies for a lead a person approved, whatever the agent called it", () => {
    expect(shouldNotifySales({ classification: "needs_review", status: "completed", approvedInReview: true })).toBe(true);
    // partial results are never reviewed, so an approval can't apply to one
    expect(shouldNotifySales({ classification: "needs_review", status: "partial", approvedInReview: true })).toBe(false);
  });
});
