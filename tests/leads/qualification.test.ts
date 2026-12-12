import { describe, expect, it } from "vitest";
import { buildQualification, type QualificationContext } from "@/lib/leads/qualification";
import { shouldNotifySales } from "@/lib/leads/scoring";
import {
  companyResearch,
  found,
  evidence,
  personResearch,
  qualificationExtraction,
  unknown,
  unresolvedPersonResearch,
} from "../support/fixtures";

const context = (overrides: Partial<QualificationContext> = {}): QualificationContext => ({
  signup: { useCase: "We need reliable background jobs for billing.", createdAt: "2026-12-12T09:00:00.000Z" },
  person: personResearch(),
  company: companyResearch(),
  isPartial: false,
  hotThreshold: 80,
  ...overrides,
});

describe("buildQualification", () => {
  it("scores a well-evidenced lead in code and classifies it hot", () => {
    const result = buildQualification(qualificationExtraction(), context());
    // 95*.35 + 90*.20 + 95*.20 + 90*.25 = 92.75
    expect(result.score).toBe(93);
    expect(result.coverage).toBe(1);
    expect(result.classification).toBe("hot");
    expect(result.confidence).toBe("high");
    expect(result.criteria.industry.contribution).toBe(33.3);
  });

  it("attaches the research evidence to each criterion", () => {
    const result = buildQualification(qualificationExtraction(), context());
    expect(result.criteria.role.evidence[0].url).toBe("https://profiles.test/in/ada-lovelace");
    expect(result.criteria.productNeed.evidence.map((item) => item.party)).toEqual(["signup", "first"]);
  });

  it("treats a criterion as unknown when the findings it points at are empty", () => {
    const result = buildQualification(
      qualificationExtraction(),
      context({ company: companyResearch({ employeeRange: unknown() }) }),
    );
    expect(result.criteria.companySize.score).toBeNull();
    expect(result.criteria.companySize.contribution).toBeNull();
    expect(result.coverage).toBe(0.8);
  });

  it("ignores a score the model gave without pointing at any finding", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.industry = { score: 99, reasoning: "Sounds like software.", supportingFindings: [] };
    expect(buildQualification(extraction, context()).criteria.industry.score).toBeNull();
  });

  it("does not let the signup's own words settle a criterion about the company", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.industry = { score: 95, reasoning: "They say so.", supportingFindings: ["signup.useCase"] };
    const result = buildQualification(extraction, context());
    expect(result.criteria.industry.score).toBeNull();
  });

  it("leaves the role unknown when the person could not be identified", () => {
    const result = buildQualification(qualificationExtraction(), context({ person: unresolvedPersonResearch() }));
    expect(result.criteria.role.score).toBeNull();
    expect(result.coverage).toBe(0.8);
    // missing person research lowers confidence, it does not lower the score
    expect(result.score).toBe(92);
    expect(result.confidence).toBe("medium");
  });

  it("does not count a criterion supported only by inferences", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.productNeed = { score: 90, reasoning: "Probably needs it.", supportingFindings: ["company.needSignals"] };
    const company = companyResearch({
      needSignals: [{ signal: "Likely runs async work", basis: "inferred", evidence: [evidence()] }],
    });
    expect(buildQualification(extraction, context({ company })).criteria.productNeed.score).toBeNull();
  });

  it("does not turn a fully inferred picture into a hot lead", () => {
    const inferred = { basis: "inferred" as const, confidence: "medium" as const };
    const company = companyResearch({
      industry: found("SaaS", inferred),
      overview: found("Probably software.", inferred),
      employeeRange: found("51-200" as const, inferred),
    });
    const person = personResearch({ jobTitle: found("CTO", inferred) });
    const extraction = qualificationExtraction();
    extraction.criteria.productNeed.supportingFindings = ["company.needSignals"];
    const result = buildQualification(
      extraction,
      context({ company: { ...company, needSignals: [], hiring: [] }, person }),
    );
    expect(result.score).toBeNull();
    expect(result.classification).toBe("needs_review");
  });

  it("withholds the score below the coverage floor even if the one known criterion is excellent", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.productNeed.supportingFindings = ["company.hiring"];
    const result = buildQualification(
      extraction,
      context({
        person: unresolvedPersonResearch(),
        company: companyResearch({ employeeRange: unknown(), hiring: [], needSignals: [] }),
      }),
    );
    // only industry (35%) is left standing
    expect(result.coverage).toBe(0.35);
    expect(result.preliminaryScore).toBe(95);
    expect(result.score).toBeNull();
    expect(result.classification).toBe("needs_review");
  });

  it("holds a high score back when no evidence comes from outside the company", () => {
    const firstPartyOnly = evidence({ party: "first", url: "https://example.com/about" });
    const company = companyResearch({
      industry: found("SaaS", { evidence: [firstPartyOnly] }),
      employeeRange: found("51-200" as const, { evidence: [firstPartyOnly] }),
    });
    const person = personResearch({ jobTitle: found("CTO", { evidence: [firstPartyOnly] }) });
    const result = buildQualification(qualificationExtraction(), context({ company, person }));
    expect(result.score).toBe(93);
    expect(result.classification).toBe("needs_review");
    expect(result.classificationReasons[0]).toContain("own pages");
  });

  it("needs review when the model reports a material conflict", () => {
    const result = buildQualification(
      qualificationExtraction({
        conflicts: [{ description: "Profile says 12 employees, directory says 400.", material: true }],
      }),
      context(),
    );
    expect(result.classification).toBe("needs_review");
    expect(result.conflicts).toEqual(["Profile says 12 employees, directory says 400."]);
    expect(result.caveats).toEqual([]);
  });

  it("keeps a minor discrepancy as a caveat without changing the classification", () => {
    const clean = buildQualification(qualificationExtraction(), context());
    const result = buildQualification(
      qualificationExtraction({
        conflicts: [{ description: "Headcount estimates differ: 51-200 and about 80.", material: false }],
      }),
      context(),
    );
    expect(result.classification).toBe(clean.classification);
    expect(result.conflicts).toEqual([]);
    expect(result.caveats).toEqual(["Headcount estimates differ: 51-200 and about 80."]);
  });

  it("classifies partial research without ever calling it hot", () => {
    const result = buildQualification(qualificationExtraction(), context({ person: null, isPartial: true }));
    expect(result.criteria.role.score).toBeNull();
    expect(result.score).toBe(92);
    expect(result.classification).toBe("needs_review");
    expect(shouldNotifySales({ classification: result.classification, status: "partial" })).toBe(false);
  });

  it("scores a poor fit as cold rather than unknown", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.industry.score = 10;
    extraction.criteria.companySize.score = 20;
    extraction.criteria.role.score = 15;
    extraction.criteria.productNeed.score = 5;
    const result = buildQualification(extraction, context());
    expect(result.score).toBe(12);
    expect(result.classification).toBe("cold");
  });

  it("drops buying signals that have nothing behind them", () => {
    const extraction = qualificationExtraction({
      buyingSignals: [
        { signal: "Hiring for background jobs", kind: "observed", supportingFindings: ["company.hiring"] },
        { signal: "Just raised a round", kind: "observed", supportingFindings: ["company.recentDevelopments"] },
        { signal: "No support given", kind: "observed", supportingFindings: [] },
      ],
    });
    const result = buildQualification(extraction, context());
    expect(result.buyingSignals.map((signal) => signal.signal)).toEqual(["Hiring for background jobs"]);
  });

  it("relabels an 'observed' signal that only rests on inference", () => {
    const company = companyResearch({
      needSignals: [{ signal: "Likely runs async work", basis: "inferred", evidence: [evidence()] }],
    });
    const extraction = qualificationExtraction({
      buyingSignals: [{ signal: "Needs a queue", kind: "observed", supportingFindings: ["company.needSignals"] }],
    });
    expect(buildQualification(extraction, context({ company })).buyingSignals[0].kind).toBe("inferred");
  });

  it("rounds and clamps criterion scores", () => {
    const extraction = qualificationExtraction();
    extraction.criteria.industry.score = 150;
    extraction.criteria.role.score = 72.6;
    const result = buildQualification(extraction, context());
    expect(result.criteria.industry.score).toBe(100);
    expect(result.criteria.role.score).toBe(73);
  });
});
