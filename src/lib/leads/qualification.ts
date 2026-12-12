import { criterionKeys, idealCustomerProfile, type CriterionKey } from "@/config/ideal-customer-profile";
import type {
  Basis,
  CompanyResearch,
  Confidence,
  CriterionResult,
  Evidence,
  Finding,
  FindingKey,
  PersonResearch,
  Qualification,
  QualificationExtraction,
} from "@/lib/ai/schemas";
import { calculateFitScore, calculateResearchConfidence, classifyLead, type CriterionScores } from "./scoring";

export type QualificationContext = {
  signup: { useCase: string; createdAt: string };
  person: PersonResearch | null;
  company: CompanyResearch | null;
  // one research branch failed
  isPartial: boolean;
  hotThreshold: number;
};

type Support = { evidence: Evidence[]; confidence: Confidence; basis: Basis };

const MAX_EVIDENCE_PER_CRITERION = 4;

function fromFinding(finding: Finding<unknown> | undefined): Support | null {
  if (!finding || finding.value === null || finding.evidence.length === 0) return null;
  return { evidence: finding.evidence, confidence: finding.confidence, basis: finding.basis };
}

function fromItems(items: { evidence: Evidence[]; basis?: Basis }[] | undefined): Support | null {
  if (!items || items.length === 0) return null;
  const evidence = items.flatMap((item) => item.evidence);
  if (evidence.length === 0) return null;
  // list items carry verified quotes but no confidence of their own
  const allInferred = items.every((item) => item.basis === "inferred");
  return { evidence, confidence: "medium", basis: allInferred ? "inferred" : "verified" };
}

// What the research actually holds for a finding the model pointed at.
// null means there is nothing there, whatever the model said about it.
function getSupport(key: FindingKey, { signup, person, company }: QualificationContext): Support | null {
  switch (key) {
    case "signup.useCase":
      return {
        evidence: [
          {
            sourceId: "signup",
            url: "",
            title: "Signup form",
            excerpt: signup.useCase.length > 320 ? `${signup.useCase.slice(0, 319)}…` : signup.useCase,
            retrievedAt: signup.createdAt,
            party: "signup",
          },
        ],
        confidence: "high",
        basis: "verified",
      };
    case "person.jobTitle":
      return fromFinding(person?.jobTitle);
    case "person.department":
      return fromFinding(person?.department);
    case "person.seniority":
      return fromFinding(person?.seniority);
    case "person.summary":
      return fromFinding(person?.summary);
    case "person.experience":
      return fromItems(person?.experience);
    case "person.publicWork":
      return fromItems(person?.publicWork);
    case "company.overview":
      return fromFinding(company?.overview);
    case "company.industry":
      return fromFinding(company?.industry);
    case "company.employeeRange":
      return fromFinding(company?.employeeRange);
    case "company.businessModel":
      return fromFinding(company?.businessModel);
    case "company.engineeringPresence":
      return fromFinding(company?.engineeringPresence);
    case "company.products":
      return fromItems(company?.products);
    case "company.technologies":
      return fromItems(company?.technologies);
    case "company.recentDevelopments":
      return fromItems(company?.recentDevelopments);
    case "company.hiring":
      return fromItems(company?.hiring);
    case "company.needSignals":
      return fromItems(company?.needSignals);
  }
}

// A criterion about the company can't be settled by what the person typed in
// the form, and a criterion about the person needs research on the person.
const requiredSource: Record<CriterionKey, "company." | "person." | null> = {
  industry: "company.",
  companySize: "company.",
  role: "person.",
  productNeed: null,
};

const confidenceRank: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

function dedupeEvidence(evidence: Evidence[], limit: number): Evidence[] {
  const seen = new Set<string>();
  const result: Evidence[] = [];
  for (const item of evidence) {
    const key = `${item.sourceId}:${item.excerpt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length === limit) break;
  }
  return result;
}

function resolveCriterion(
  key: CriterionKey,
  extracted: QualificationExtraction["criteria"][CriterionKey],
  context: QualificationContext,
): Omit<CriterionResult, "contribution"> {
  const required = requiredSource[key];
  const supports = [...new Set(extracted.supportingFindings)]
    .map((findingKey) => ({ findingKey, support: getSupport(findingKey, context) }))
    .filter((entry): entry is { findingKey: FindingKey; support: Support } => entry.support !== null);

  // the score only stands if at least one supporting finding is more than an
  // inference and comes from the right kind of research
  const solid = supports.filter(
    ({ findingKey, support }) => support.basis !== "inferred" && (!required || findingKey.startsWith(required)),
  );

  const isKnown = extracted.score !== null && Number.isFinite(extracted.score) && solid.length > 0;

  const confidence = isKnown
    ? solid.reduce<Confidence>(
        (best, { support }) => (confidenceRank[support.confidence] > confidenceRank[best] ? support.confidence : best),
        "low",
      )
    : null;

  return {
    score: isKnown ? Math.round(Math.min(100, Math.max(0, extracted.score!))) : null,
    reasoning: extracted.reasoning,
    confidence,
    weight: idealCustomerProfile.weights[key],
    supportingFindings: supports.map(({ findingKey }) => findingKey),
    evidence: dedupeEvidence(
      supports.flatMap(({ support }) => support.evidence),
      MAX_EVIDENCE_PER_CRITERION,
    ),
  };
}

// Combines the model's per-criterion judgement with what the research can
// actually back up, then scores and classifies in code.
export function buildQualification(extraction: QualificationExtraction, context: QualificationContext): Qualification {
  const resolved = Object.fromEntries(
    criterionKeys.map((key) => [key, resolveCriterion(key, extraction.criteria[key], context)]),
  ) as Record<CriterionKey, Omit<CriterionResult, "contribution">>;

  const scores = Object.fromEntries(criterionKeys.map((key) => [key, resolved[key].score])) as CriterionScores;
  const fit = calculateFitScore(scores);

  const confidence = calculateResearchConfidence({
    criteria: Object.fromEntries(criterionKeys.map((key) => [key, resolved[key].confidence])) as Record<
      CriterionKey,
      Confidence | null
    >,
    identity: context.person?.identity.status ?? null,
    isPartial: context.isPartial,
  });

  const hasThirdPartyEvidence = criterionKeys.some(
    (key) => resolved[key].score !== null && resolved[key].evidence.some((item) => item.party === "third"),
  );

  // only a contradiction that matters sends a lead to review. The first real
  // runs listed things like two headcount estimates in neighbouring ranges,
  // which made every lead a needs_review.
  const conflicts = extraction.conflicts.filter((conflict) => conflict.material).map((conflict) => conflict.description);
  const caveats = extraction.conflicts.filter((conflict) => !conflict.material).map((conflict) => conflict.description);

  const { classification, reasons } = classifyLead({
    score: fit.score,
    coverage: fit.coverage,
    confidence,
    hasConflicts: conflicts.length > 0,
    isPartial: context.isPartial,
    hasThirdPartyEvidence,
    hotThreshold: context.hotThreshold,
  });

  const buyingSignals = extraction.buyingSignals.flatMap((signal) => {
    const supports = signal.supportingFindings
      .map((findingKey) => getSupport(findingKey, context))
      .filter((support): support is Support => support !== null);
    if (supports.length === 0) return [];
    // "observed" has to rest on something a source states
    const observed = signal.kind === "observed" && supports.some((support) => support.basis !== "inferred");
    return [
      {
        signal: signal.signal,
        kind: observed ? ("observed" as const) : ("inferred" as const),
        evidence: dedupeEvidence(
          supports.flatMap((support) => support.evidence),
          2,
        ),
      },
    ];
  });

  return {
    score: fit.score,
    preliminaryScore: fit.preliminaryScore,
    coverage: fit.coverage,
    classification,
    classificationReasons: reasons,
    confidence,
    criteria: Object.fromEntries(
      criterionKeys.map((key) => [key, { ...resolved[key], contribution: fit.contributions[key] }]),
    ) as Qualification["criteria"],
    reasoning: extraction.reasoning,
    buyingSignals,
    conflicts,
    caveats,
    recommendedNextStep: extraction.recommendedNextStep,
  };
}
