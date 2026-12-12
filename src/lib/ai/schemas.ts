import { z } from "zod";

// Two families of schemas live here.
//
// "Extraction" schemas are what the model is asked to produce. It never writes
// a URL: it cites source ids with a quote, and code turns those into evidence.
// They deliberately avoid optional fields, records and numeric bounds, because
// Claude's native structured output only supports a subset of JSON Schema and
// the provider falls back to a forced tool call (which current models reject)
// when a schema steps outside it.
//
// The "research" schemas are what gets stored: the same findings with
// citations replaced by evidence that was checked against retrieved content.

export const confidenceSchema = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof confidenceSchema>;

// verified: stated directly by a source. estimated: a source gives an
// approximation. inferred: a conclusion drawn from sources, not stated by one.
export const basisSchema = z.enum(["verified", "estimated", "inferred"]);
export type Basis = z.infer<typeof basisSchema>;

export const identityStatusSchema = z.enum(["confirmed", "probable", "ambiguous", "unresolved"]);
export type IdentityStatus = z.infer<typeof identityStatusSchema>;

// first: the company's own site. third: anyone else. signup: what the person
// typed into the form.
export const sourcePartySchema = z.enum(["first", "third", "signup"]);
export type SourceParty = z.infer<typeof sourcePartySchema>;

export const citationSchema = z.object({
  sourceId: z.string().describe("Id of a source returned by a tool, e.g. s3"),
  quote: z.string().describe("Short passage copied word for word from that source"),
});
export type Citation = z.infer<typeof citationSchema>;

export const evidenceSchema = z.object({
  sourceId: z.string(),
  url: z.string(),
  title: z.string(),
  excerpt: z.string(),
  retrievedAt: z.string(),
  party: sourcePartySchema,
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const sourceSummarySchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  party: sourcePartySchema,
  retrievedAt: z.string(),
});
export type SourceSummary = z.infer<typeof sourceSummarySchema>;

function citedFinding<T extends z.ZodType>(value: T) {
  return z.object({
    value: value.nullable().describe("null when no source supports a value"),
    confidence: confidenceSchema,
    basis: basisSchema,
    citations: z.array(citationSchema),
  });
}

function finding<T extends z.ZodType>(value: T) {
  return z.object({
    value: value.nullable(),
    confidence: confidenceSchema,
    basis: basisSchema,
    evidence: z.array(evidenceSchema),
  });
}

export type Finding<T> = {
  value: T | null;
  confidence: Confidence;
  basis: Basis;
  evidence: Evidence[];
};

export const senioritySchema = z.enum(["founder", "executive", "director", "manager", "senior_ic", "ic", "other"]);
export const publicWorkKindSchema = z.enum(["article", "talk", "podcast", "open_source", "other"]);
export const employeeRangeSchema = z.enum(["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5000+"]);

// What the person research model returns.

export const personExtractionSchema = z.object({
  identity: z.object({
    status: identityStatusSchema,
    matchedName: z.string().nullable().describe("Name exactly as the matched profile shows it"),
    matchedEmployer: z.string().nullable().describe("Current employer according to the matched profile"),
    candidateCount: z.number().describe("How many distinct people with this name the searches surfaced"),
    reasoning: z.string(),
    citations: z.array(citationSchema),
  }),
  jobTitle: citedFinding(z.string()),
  department: citedFinding(z.string()),
  seniority: citedFinding(senioritySchema),
  summary: citedFinding(z.string()),
  profiles: z.array(
    z.object({
      label: z.string().describe("e.g. LinkedIn, GitHub, personal site"),
      sourceId: z.string(),
    }),
  ),
  experience: z.array(
    z.object({
      title: z.string(),
      company: z.string(),
      period: z.string().nullable(),
      citations: z.array(citationSchema),
    }),
  ),
  publicWork: z.array(
    z.object({
      title: z.string(),
      kind: publicWorkKindSchema,
      relevance: z.string().describe("Why this matters for the product, in one sentence"),
      citations: z.array(citationSchema),
    }),
  ),
});
export type PersonExtraction = z.infer<typeof personExtractionSchema>;

// Claude compiles an output schema into a grammar and rejects the request when
// that grammar gets too big (400, "The compiled grammar is too large"). Both
// extraction schemas are over the limit as a whole and under it in halves, so
// each is asked for in two requests over the same sources and merged.
export const personExtractionParts = [
  personExtractionSchema.pick({ identity: true, jobTitle: true, department: true, seniority: true, summary: true }),
  personExtractionSchema.pick({ profiles: true, experience: true, publicWork: true }),
];

export const personResearchSchema = z.object({
  identity: z.object({
    status: identityStatusSchema,
    matchedName: z.string().nullable(),
    matchedEmployer: z.string().nullable(),
    candidateCount: z.number(),
    reasoning: z.string(),
    // which of name / employer / domain the code could corroborate itself
    signals: z.array(z.string()),
    evidence: z.array(evidenceSchema),
  }),
  jobTitle: finding(z.string()),
  department: finding(z.string()),
  seniority: finding(senioritySchema),
  summary: finding(z.string()),
  profiles: z.array(z.object({ label: z.string(), url: z.string(), title: z.string() })),
  experience: z.array(
    z.object({
      title: z.string(),
      company: z.string(),
      period: z.string().nullable(),
      evidence: z.array(evidenceSchema),
    }),
  ),
  publicWork: z.array(
    z.object({
      title: z.string(),
      kind: publicWorkKindSchema,
      relevance: z.string(),
      evidence: z.array(evidenceSchema),
    }),
  ),
  sources: z.array(sourceSummarySchema),
});
export type PersonResearch = z.infer<typeof personResearchSchema>;

// What the company research model returns.

export const companyExtractionSchema = z.object({
  match: z.object({
    status: z.enum(["confirmed", "probable", "unresolved"]),
    matchedName: z.string().nullable(),
    reasoning: z.string(),
    citations: z.array(citationSchema),
  }),
  overview: citedFinding(z.string()),
  industry: citedFinding(z.string()),
  employeeRange: citedFinding(employeeRangeSchema),
  businessModel: citedFinding(z.string()),
  engineeringPresence: citedFinding(z.string()),
  products: z.array(
    z.object({ name: z.string(), description: z.string(), citations: z.array(citationSchema) }),
  ),
  technologies: z.array(z.object({ name: z.string(), citations: z.array(citationSchema) })),
  recentDevelopments: z.array(
    z.object({ summary: z.string(), date: z.string().nullable(), citations: z.array(citationSchema) }),
  ),
  hiring: z.array(
    z.object({
      role: z.string(),
      relevance: z.string().describe("What the posting says that relates to the product, if anything"),
      citations: z.array(citationSchema),
    }),
  ),
  needSignals: z.array(
    z.object({
      signal: z.string(),
      basis: basisSchema.describe("verified if a source states the need, inferred if you are concluding it"),
      citations: z.array(citationSchema),
    }),
  ),
});
export type CompanyExtraction = z.infer<typeof companyExtractionSchema>;

export const companyExtractionParts = [
  companyExtractionSchema.pick({
    match: true,
    overview: true,
    industry: true,
    employeeRange: true,
    businessModel: true,
    engineeringPresence: true,
  }),
  companyExtractionSchema.pick({
    products: true,
    technologies: true,
    recentDevelopments: true,
    hiring: true,
    needSignals: true,
  }),
];

export const companyResearchSchema = z.object({
  match: z.object({
    status: z.enum(["confirmed", "probable", "unresolved"]),
    matchedName: z.string().nullable(),
    reasoning: z.string(),
    evidence: z.array(evidenceSchema),
  }),
  website: z.string().nullable(),
  overview: finding(z.string()),
  industry: finding(z.string()),
  employeeRange: finding(employeeRangeSchema),
  businessModel: finding(z.string()),
  engineeringPresence: finding(z.string()),
  products: z.array(z.object({ name: z.string(), description: z.string(), evidence: z.array(evidenceSchema) })),
  technologies: z.array(z.object({ name: z.string(), evidence: z.array(evidenceSchema) })),
  recentDevelopments: z.array(
    z.object({ summary: z.string(), date: z.string().nullable(), evidence: z.array(evidenceSchema) }),
  ),
  hiring: z.array(z.object({ role: z.string(), relevance: z.string(), evidence: z.array(evidenceSchema) })),
  needSignals: z.array(z.object({ signal: z.string(), basis: basisSchema, evidence: z.array(evidenceSchema) })),
  sources: z.array(sourceSummarySchema),
});
export type CompanyResearch = z.infer<typeof companyResearchSchema>;

// Token and search spend for one research task, summed into the attempt row.
export const researchUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  steps: z.number(),
  searches: z.number(),
  contentRetrievals: z.number(),
  exaCostDollars: z.number(),
});
export type ResearchUsage = z.infer<typeof researchUsageSchema>;

// What one attempt spent, per step. A step that reused stored research spent
// nothing in this attempt and stays null.
export const enrichmentUsageSchema = z.object({
  person: researchUsageSchema.nullable(),
  company: researchUsageSchema.nullable(),
  qualification: z.object({ inputTokens: z.number(), outputTokens: z.number(), steps: z.number() }).nullable(),
});
export type EnrichmentUsage = z.infer<typeof enrichmentUsageSchema>;

// Qualification. The model points at findings by name instead of citing
// sources again, so a criterion can only be as well supported as the research.

export const findingKeySchema = z.enum([
  "signup.useCase",
  "person.jobTitle",
  "person.department",
  "person.seniority",
  "person.summary",
  "person.experience",
  "person.publicWork",
  "company.overview",
  "company.industry",
  "company.employeeRange",
  "company.businessModel",
  "company.engineeringPresence",
  "company.products",
  "company.technologies",
  "company.recentDevelopments",
  "company.hiring",
  "company.needSignals",
]);
export type FindingKey = z.infer<typeof findingKeySchema>;

const criterionExtractionSchema = z.object({
  score: z.number().nullable().describe("0 to 100, or null when the findings don't let you judge"),
  reasoning: z.string(),
  supportingFindings: z.array(findingKeySchema),
});

export const qualificationExtractionSchema = z.object({
  criteria: z.object({
    industry: criterionExtractionSchema,
    companySize: criterionExtractionSchema,
    role: criterionExtractionSchema,
    productNeed: criterionExtractionSchema,
  }),
  reasoning: z.string().describe("Two or three sentences a salesperson can read"),
  buyingSignals: z.array(
    z.object({
      signal: z.string(),
      kind: z.enum(["observed", "inferred"]),
      supportingFindings: z.array(findingKeySchema),
    }),
  ),
  conflicts: z.array(
    z.object({
      description: z.string(),
      material: z.boolean().describe("true only if the contradiction changes who this lead is or how a criterion scores"),
    }),
  ),
  recommendedNextStep: z.string(),
});
export type QualificationExtraction = z.infer<typeof qualificationExtractionSchema>;

export const criterionResultSchema = z.object({
  // null means unknown, which is different from a score of 0
  score: z.number().nullable(),
  reasoning: z.string(),
  confidence: confidenceSchema.nullable(),
  weight: z.number(),
  // points this criterion adds to the final score, after renormalising for unknowns
  contribution: z.number().nullable(),
  supportingFindings: z.array(findingKeySchema),
  evidence: z.array(evidenceSchema),
});
export type CriterionResult = z.infer<typeof criterionResultSchema>;

export const classificationSchema = z.enum(["hot", "warm", "cold", "needs_review"]);
export type Classification = z.infer<typeof classificationSchema>;

export const qualificationSchema = z.object({
  score: z.number().nullable(),
  // what the weights give before the coverage check, kept for transparency
  preliminaryScore: z.number().nullable(),
  coverage: z.number(),
  classification: classificationSchema,
  classificationReasons: z.array(z.string()),
  confidence: confidenceSchema,
  criteria: z.object({
    industry: criterionResultSchema,
    companySize: criterionResultSchema,
    role: criterionResultSchema,
    productNeed: criterionResultSchema,
  }),
  reasoning: z.string(),
  buyingSignals: z.array(
    z.object({
      signal: z.string(),
      kind: z.enum(["observed", "inferred"]),
      evidence: z.array(evidenceSchema),
    }),
  ),
  // contradictions that put the lead in needs_review
  conflicts: z.array(z.string()),
  // smaller discrepancies worth a look. Results stored before this existed have none.
  caveats: z.array(z.string()).default([]),
  recommendedNextStep: z.string(),
});
export type Qualification = z.infer<typeof qualificationSchema>;

// The JSONB stored on signups.enrichment.
export const enrichmentSchema = z.object({
  version: z.number(),
  person: personResearchSchema.nullable(),
  company: companyResearchSchema.nullable(),
  qualification: qualificationSchema.nullable(),
  // set when a branch failed, so the UI can say which part is missing and why
  personError: z.string().nullable(),
  companyError: z.string().nullable(),
  model: z.string(),
  completedAt: z.string(),
});
export type Enrichment = z.infer<typeof enrichmentSchema>;
