import { criterionKeys, idealCustomerProfile, type CriterionKey } from "@/config/ideal-customer-profile";
import type { Classification, Confidence, IdentityStatus } from "@/lib/ai/schemas";

// Everything here is plain arithmetic on what the model and the research
// produced. The model never sees or sets the overall score.

export type CriterionScores = Record<CriterionKey, number | null>;

export type FitScore = {
  // weighted average of the known criteria, before the coverage check
  preliminaryScore: number | null;
  // the score shown to people; null when too little is known to stand behind one
  score: number | null;
  // share of the total weight that had a known score, 0 to 1
  coverage: number;
  // points each known criterion adds to preliminaryScore
  contributions: Record<CriterionKey, number | null>;
};

const { weights, thresholds } = idealCustomerProfile;

// Work in whole percentage points so 0.35 + 0.2 + 0.25 is exactly 80.
const weightPoints = Object.fromEntries(
  criterionKeys.map((key) => [key, Math.round(weights[key] * 100)]),
) as Record<CriterionKey, number>;

function clampScore(score: number): number {
  return Math.min(100, Math.max(0, score));
}

export function calculateFitScore(scores: CriterionScores): FitScore {
  // keep unknown criteria separate from a genuine zero-fit score: they are
  // left out and the remaining weights carry the whole score
  const known = criterionKeys.filter((key) => scores[key] !== null);
  const knownPoints = known.reduce((total, key) => total + weightPoints[key], 0);
  const coverage = knownPoints / 100;

  const contributions = Object.fromEntries(criterionKeys.map((key) => [key, null])) as FitScore["contributions"];

  if (knownPoints === 0) {
    return { preliminaryScore: null, score: null, coverage: 0, contributions };
  }

  let weighted = 0;
  for (const key of known) {
    const points = (clampScore(scores[key]!) * weightPoints[key]) / knownPoints;
    contributions[key] = Math.round(points * 10) / 10;
    weighted += points;
  }

  const preliminaryScore = Math.round(weighted);
  const score = coverage >= thresholds.minCoverage ? preliminaryScore : null;

  return { preliminaryScore, score, coverage, contributions };
}

const confidenceValue: Record<Confidence, number> = { high: 1, medium: 0.6, low: 0.3 };

export type ConfidenceInput = {
  // confidence of each criterion's supporting research, null when the criterion is unknown
  criteria: Record<CriterionKey, Confidence | null>;
  identity: IdentityStatus | null;
  isPartial: boolean;
};

// How much the research as a whole can be trusted. Separate from the score:
// a lead can score 90 on thin evidence, and that should not read as "sure".
export function calculateResearchConfidence({ criteria, identity, isPartial }: ConfidenceInput): Confidence {
  const weighted = criterionKeys.reduce((total, key) => {
    const confidence = criteria[key];
    return total + (confidence ? confidenceValue[confidence] * weightPoints[key] : 0);
  }, 0);
  const average = weighted / 100;

  let confidence: Confidence = average >= 0.75 ? "high" : average >= 0.45 ? "medium" : "low";

  // we can't be highly confident about a lead when we aren't sure who the
  // person is, or when half the research is missing
  if (confidence === "high" && (identity !== "confirmed" || isPartial)) {
    confidence = "medium";
  }

  return confidence;
}

export type ClassificationInput = {
  score: number | null;
  coverage: number;
  confidence: Confidence;
  hasConflicts: boolean;
  isPartial: boolean;
  // at least one scored criterion rests on something other than the company's own pages or the signup
  hasThirdPartyEvidence: boolean;
  hotThreshold: number;
};

export type ClassificationResult = {
  classification: Classification;
  reasons: string[];
};

export function classifyLead(input: ClassificationInput): ClassificationResult {
  const { score, coverage, confidence, hasConflicts, isPartial, hasThirdPartyEvidence, hotThreshold } = input;

  if (score === null) {
    return {
      classification: "needs_review",
      reasons: [`Only ${Math.round(coverage * 100)}% of the scoring criteria are backed by evidence.`],
    };
  }

  const reviewReasons: string[] = [];
  if (hasConflicts) reviewReasons.push("The research contains conflicting evidence.");
  if (confidence === "low") reviewReasons.push("Research confidence is low.");
  if (reviewReasons.length > 0) return { classification: "needs_review", reasons: reviewReasons };

  if (score >= hotThreshold) {
    // a high score is not enough on its own to send someone to sales
    const missing: string[] = [];
    if (coverage < thresholds.hotMinCoverage) {
      missing.push(`Evidence covers ${Math.round(coverage * 100)}% of the criteria, below the ${Math.round(thresholds.hotMinCoverage * 100)}% a hot lead needs.`);
    }
    if (isPartial) missing.push("Part of the research failed, so the picture is incomplete.");
    if (!hasThirdPartyEvidence) missing.push("Nothing outside the company's own pages supports the score.");

    if (missing.length > 0) return { classification: "needs_review", reasons: missing };
    return { classification: "hot", reasons: [`Score of ${score} meets the hot threshold of ${hotThreshold}.`] };
  }

  if (score >= thresholds.warm) {
    return { classification: "warm", reasons: [`Score of ${score} is between ${thresholds.warm} and ${hotThreshold - 1}.`] };
  }

  return { classification: "cold", reasons: [`Score of ${score} is below ${thresholds.warm}.`] };
}

// Sales only hear about hot leads whose enrichment finished in full, and about
// leads a person approved after the agent asked for a review.
export function shouldNotifySales(lead: {
  classification: Classification;
  status: "pending" | "processing" | "completed" | "partial" | "failed";
  approvedInReview?: boolean;
}): boolean {
  if (lead.status !== "completed") return false;
  return lead.approvedInReview === true || lead.classification === "hot";
}
