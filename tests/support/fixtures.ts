import type { CompanyResearch, Evidence, Finding, PersonResearch, QualificationExtraction } from "@/lib/ai/schemas";

// Hand-written research results for tests. None of this came from a real
// search; the people, companies and URLs are placeholders on reserved domains.

export function evidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    sourceId: "s1",
    url: "https://profiles.test/in/ada-lovelace",
    title: "Ada Lovelace - CTO at Example Co",
    excerpt: "Ada Lovelace is the CTO at Example Co",
    retrievedAt: "2026-12-12T10:00:00.000Z",
    party: "third",
    ...overrides,
  };
}

export function found<T>(value: T, overrides: Partial<Finding<T>> = {}): Finding<T> {
  return { value, confidence: "high", basis: "verified", evidence: [evidence()], ...overrides };
}

export function unknown<T>(): Finding<T> {
  return { value: null, confidence: "low", basis: "inferred", evidence: [] };
}

const firstParty = (excerpt: string) =>
  evidence({ sourceId: "s2", url: "https://example.com/about", title: "About Example Co", excerpt, party: "first" });

export function personResearch(overrides: Partial<PersonResearch> = {}): PersonResearch {
  return {
    identity: {
      status: "confirmed",
      matchedName: "Ada Lovelace",
      matchedEmployer: "Example Co",
      candidateCount: 1,
      reasoning: "Name and employer match and the profile names the company.",
      signals: ["name", "employer", "source links person and company"],
      evidence: [evidence()],
    },
    jobTitle: found("CTO"),
    department: found("Engineering"),
    seniority: found("executive" as const),
    summary: found("Leads the platform team at Example Co."),
    profiles: [{ label: "Profile", url: "https://profiles.test/in/ada-lovelace", title: "Ada Lovelace" }],
    experience: [{ title: "Staff Engineer", company: "Initech", period: "2019-2022", evidence: [evidence()] }],
    publicWork: [],
    sources: [],
    ...overrides,
  };
}

export function unresolvedPersonResearch(): PersonResearch {
  return personResearch({
    identity: {
      status: "unresolved",
      matchedName: null,
      matchedEmployer: null,
      candidateCount: 0,
      reasoning: "No profile matched the name and company.",
      signals: [],
      evidence: [],
    },
    jobTitle: unknown(),
    department: unknown(),
    seniority: unknown(),
    summary: unknown(),
    profiles: [],
    experience: [],
  });
}

export function companyResearch(overrides: Partial<CompanyResearch> = {}): CompanyResearch {
  return {
    match: {
      status: "confirmed",
      matchedName: "Example Co",
      reasoning: "The domain matches the signup.",
      evidence: [firstParty("Example Co builds billing software")],
    },
    website: "https://example.com",
    overview: found("Example Co builds billing software for SaaS companies.", {
      evidence: [firstParty("Example Co builds billing software")],
    }),
    industry: found("SaaS", { evidence: [evidence({ sourceId: "s3", url: "https://directory.test/example-co", title: "Example Co", excerpt: "Industry: Software as a Service" })] }),
    employeeRange: found("51-200" as const, {
      basis: "estimated",
      confidence: "medium",
      evidence: [evidence({ sourceId: "s3", url: "https://directory.test/example-co", title: "Example Co", excerpt: "51-200 employees" })],
    }),
    businessModel: found("B2B subscription", { evidence: [firstParty("plans billed monthly per seat")] }),
    engineeringPresence: found("Has an engineering blog and open roles.", {
      evidence: [firstParty("from the Example Co engineering team")],
    }),
    products: [{ name: "Billing API", description: "Usage-based billing", evidence: [firstParty("usage-based billing API")] }],
    technologies: [],
    recentDevelopments: [],
    hiring: [
      {
        role: "Senior Backend Engineer",
        relevance: "Owns background job infrastructure",
        evidence: [firstParty("own our background job infrastructure")],
      },
    ],
    needSignals: [
      {
        signal: "Hiring for background job reliability",
        basis: "verified",
        evidence: [firstParty("own our background job infrastructure")],
      },
    ],
    sources: [],
    ...overrides,
  };
}

export function qualificationExtraction(overrides: Partial<QualificationExtraction> = {}): QualificationExtraction {
  return {
    criteria: {
      industry: { score: 95, reasoning: "A SaaS company.", supportingFindings: ["company.industry", "company.overview"] },
      companySize: { score: 90, reasoning: "Inside the 20-500 range.", supportingFindings: ["company.employeeRange"] },
      role: { score: 95, reasoning: "CTO, a technical decision maker.", supportingFindings: ["person.jobTitle"] },
      productNeed: {
        score: 90,
        reasoning: "Asked about background jobs and is hiring for them.",
        supportingFindings: ["signup.useCase", "company.hiring"],
      },
    },
    reasoning: "A SaaS company in range with a technical buyer and a stated need.",
    buyingSignals: [
      { signal: "Hiring a backend engineer for background jobs", kind: "observed", supportingFindings: ["company.hiring"] },
    ],
    conflicts: [],
    recommendedNextStep: "Offer a technical walkthrough to the CTO.",
    ...overrides,
  };
}
