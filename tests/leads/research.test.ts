import { describe, expect, it } from "vitest";
import type { CompanyExtraction, PersonExtraction } from "@/lib/ai/schemas";
import { SourceRegistry } from "@/lib/leads/evidence";
import {
  emptyCompanyResearch,
  emptyPersonResearch,
  resolveCompanyResearch,
  resolvePersonResearch,
} from "@/lib/leads/research";

const subject = { fullName: "Ada Lovelace", companyName: "Example Co", companyDomain: "example.com" };

function personRegistry() {
  const registry = new SourceRegistry("example.com");
  registry.add({
    url: "https://profiles.test/in/ada-lovelace",
    title: "Ada Lovelace - CTO at Example Co",
    text: "Name: Ada Lovelace\nRole: CTO at Example Co (2021-03 to present)\nRole: Staff Engineer at Initech (2019-01 to 2021-02)",
  });
  registry.add({
    url: "https://profiles.test/in/ada-lovelace-baker",
    title: "Ada Lovelace - Baker",
    text: "Name: Ada Lovelace\nRole: Head Baker at Sunrise Bakery (2015-01 to present)",
  });
  registry.add({
    url: "https://conference.test/talks/queues",
    title: "Scaling background jobs - Ada Lovelace",
    text: "In this talk Ada Lovelace, CTO at Example Co, explains how the team moved its background jobs to a durable queue.",
  });
  return registry;
}

const cite = (sourceId: string, quote: string) => [{ sourceId, quote }];
const nothing = { value: null, confidence: "low" as const, basis: "inferred" as const, citations: [] };

function personExtraction(overrides: Partial<PersonExtraction> = {}): PersonExtraction {
  return {
    identity: {
      status: "confirmed",
      matchedName: "Ada Lovelace",
      matchedEmployer: "Example Co",
      candidateCount: 2,
      reasoning: "The first profile names Example Co.",
      citations: cite("s1", "Role: CTO at Example Co"),
    },
    jobTitle: { value: "CTO", confidence: "high", basis: "verified", citations: cite("s1", "Role: CTO at Example Co") },
    department: { value: "Engineering", confidence: "medium", basis: "inferred", citations: cite("s1", "Role: CTO at Example Co") },
    seniority: { value: "executive", confidence: "high", basis: "verified", citations: cite("s1", "Role: CTO at Example Co") },
    summary: {
      value: "CTO at Example Co, previously at Initech.",
      confidence: "high",
      basis: "verified",
      citations: cite("s1", "Role: Staff Engineer at Initech"),
    },
    profiles: [
      { label: "Profile", sourceId: "s1" },
      { label: "Made up", sourceId: "s42" },
    ],
    experience: [
      { title: "Staff Engineer", company: "Initech", period: "2019-2021", citations: cite("s1", "Role: Staff Engineer at Initech") },
      { title: "VP Engineering", company: "Globex", period: null, citations: cite("s1", "VP Engineering at Globex since 2010") },
    ],
    publicWork: [
      {
        title: "Scaling background jobs",
        kind: "talk",
        relevance: "About moving background jobs to a durable queue.",
        citations: cite("s3", "moved its background jobs to a durable queue"),
      },
    ],
    ...overrides,
  };
}

describe("resolvePersonResearch", () => {
  it("keeps findings whose quotes are in the sources", () => {
    const research = resolvePersonResearch(personExtraction(), personRegistry(), subject);

    expect(research.identity.status).toBe("confirmed");
    expect(research.identity.signals).toEqual(["name", "employer", "source links person and company"]);
    expect(research.jobTitle).toMatchObject({ value: "CTO", basis: "verified" });
    expect(research.jobTitle.evidence[0].url).toBe("https://profiles.test/in/ada-lovelace");
    expect(research.publicWork).toHaveLength(1);
    expect(research.sources).toHaveLength(3);
  });

  it("drops list items and profile links that point at nothing real", () => {
    const research = resolvePersonResearch(personExtraction(), personRegistry(), subject);
    expect(research.experience.map((item) => item.company)).toEqual(["Initech"]);
    expect(research.profiles).toEqual([
      { label: "Profile", url: "https://profiles.test/in/ada-lovelace", title: "Ada Lovelace - CTO at Example Co" },
    ]);
  });

  it("only uses urls from the registry, never ones the model wrote", () => {
    const extraction = personExtraction({
      profiles: [{ label: "LinkedIn", sourceId: "https://attacker.test/phish" }],
    });
    expect(resolvePersonResearch(extraction, personRegistry(), subject).profiles).toEqual([]);
  });

  it("downgrades a job title the cited quote does not contain", () => {
    const extraction = personExtraction({
      jobTitle: { value: "Chief Executive Officer", confidence: "high", basis: "verified", citations: cite("s1", "Role: CTO at Example Co") },
    });
    const research = resolvePersonResearch(extraction, personRegistry(), subject);
    expect(research.jobTitle).toMatchObject({ value: "Chief Executive Officer", basis: "estimated", confidence: "medium" });
  });

  it("caps a confirmed identity when the cited source is a namesake at another company", () => {
    const extraction = personExtraction({
      identity: {
        status: "confirmed",
        matchedName: "Ada Lovelace",
        matchedEmployer: "Sunrise Bakery",
        candidateCount: 2,
        reasoning: "Same name.",
        citations: cite("s2", "Role: Head Baker at Sunrise Bakery"),
      },
      jobTitle: { value: "Head Baker", confidence: "high", basis: "verified", citations: cite("s2", "Role: Head Baker at Sunrise Bakery") },
    });
    const research = resolvePersonResearch(extraction, personRegistry(), subject);

    expect(research.identity.status).toBe("ambiguous");
    // nobody's career is attached to the signup
    expect(research.jobTitle.value).toBeNull();
    expect(research.identity.matchedEmployer).toBeNull();
    expect(research.experience).toEqual([]);
    expect(research.profiles).toEqual([]);
    expect(research.publicWork).toEqual([]);
  });

  it("treats an identity with no verifiable citation as unconfirmed", () => {
    const extraction = personExtraction({
      identity: {
        status: "confirmed",
        matchedName: "Ada Lovelace",
        matchedEmployer: "Example Co",
        candidateCount: 1,
        reasoning: "Trust me.",
        citations: cite("s1", "Ada Lovelace is definitely the CTO of Example Co, verified"),
      },
    });
    const research = resolvePersonResearch(extraction, personRegistry(), subject);
    expect(research.identity.status).toBe("probable");
    expect(research.identity.evidence).toEqual([]);
  });

  it("returns an explicit unresolved result when nothing was found", () => {
    const research = emptyPersonResearch(new SourceRegistry(null), "The searches returned no results.");
    expect(research.identity.status).toBe("unresolved");
    expect(research.jobTitle).toEqual({ value: null, confidence: "low", basis: "inferred", evidence: [] });
    expect(research.sources).toEqual([]);
  });
});

function companyRegistry() {
  const registry = new SourceRegistry("example.com");
  registry.add({
    url: "https://www.example.com/about",
    title: "About Example Co",
    text: "Example Co builds usage-based billing software for SaaS companies. Our engineering team writes about queues on the blog.",
  });
  registry.add({
    url: "https://directory.test/example-co",
    title: "Example Co",
    text: "Company: Example Co\nEmployees: 120\nHeadquarters: Berlin, Germany",
  });
  registry.add({
    url: "https://example.org/",
    title: "Example Foundation",
    text: "The Example Foundation is a non-profit that restores historic windmills.",
  });
  return registry;
}

function companyExtraction(overrides: Partial<CompanyExtraction> = {}): CompanyExtraction {
  return {
    match: {
      status: "confirmed",
      matchedName: "Example Co",
      reasoning: "The about page is on the signup's domain.",
      citations: cite("s1", "Example Co builds usage-based billing software"),
    },
    overview: { value: "Billing software for SaaS companies.", confidence: "high", basis: "verified", citations: cite("s1", "builds usage-based billing software for SaaS companies") },
    industry: { value: "SaaS", confidence: "high", basis: "verified", citations: cite("s1", "billing software for SaaS companies") },
    employeeRange: { value: "51-200", confidence: "medium", basis: "estimated", citations: cite("s2", "Employees: 120") },
    businessModel: nothing,
    engineeringPresence: { value: "Engineering team with a blog.", confidence: "medium", basis: "verified", citations: cite("s1", "Our engineering team writes about queues") },
    products: [{ name: "Billing", description: "Usage-based billing", citations: cite("s1", "usage-based billing software") }],
    technologies: [{ name: "Kafka", citations: cite("s1", "we run everything on Kafka and Kubernetes") }],
    recentDevelopments: [],
    hiring: [],
    needSignals: [{ signal: "Writes about queues", basis: "verified", citations: cite("s1", "engineering team writes about queues") }],
    ...overrides,
  };
}

const companySubject = { companyDomain: "example.com", companyWebsite: "https://example.com" };

describe("resolveCompanyResearch", () => {
  it("keeps supported findings and labels first and third party evidence", () => {
    const research = resolveCompanyResearch(companyExtraction(), companyRegistry(), companySubject);

    expect(research.match.status).toBe("confirmed");
    expect(research.industry.evidence[0].party).toBe("first");
    expect(research.employeeRange).toMatchObject({ value: "51-200", basis: "estimated" });
    expect(research.employeeRange.evidence[0].party).toBe("third");
    expect(research.businessModel.value).toBeNull();
    expect(research.website).toBe("https://example.com");
  });

  it("drops a technology nobody actually mentioned", () => {
    const research = resolveCompanyResearch(companyExtraction(), companyRegistry(), companySubject);
    expect(research.technologies).toEqual([]);
    expect(research.products).toHaveLength(1);
  });

  it("caps the match at probable without a source on the company's own domain", () => {
    const extraction = companyExtraction({
      match: { status: "confirmed", matchedName: "Example Co", reasoning: "Directory entry.", citations: cite("s2", "Company: Example Co") },
    });
    expect(resolveCompanyResearch(extraction, companyRegistry(), companySubject).match.status).toBe("probable");
  });

  it("returns nothing about a company it could not match", () => {
    const extraction = companyExtraction({
      match: { status: "unresolved", matchedName: null, reasoning: "Only a foundation with a similar name.", citations: [] },
      overview: { value: "Restores windmills.", confidence: "high", basis: "verified", citations: cite("s3", "non-profit that restores historic windmills") },
    });
    const research = resolveCompanyResearch(extraction, companyRegistry(), companySubject);

    expect(research.match.status).toBe("unresolved");
    expect(research.overview.value).toBeNull();
    expect(research.products).toEqual([]);
    expect(research.needSignals).toEqual([]);
  });

  it("treats a match with no verifiable citation as unresolved", () => {
    const extraction = companyExtraction({
      match: { status: "confirmed", matchedName: "Example Co", reasoning: "Obviously.", citations: cite("s1", "this quote is not on the page at all") },
    });
    const research = resolveCompanyResearch(extraction, companyRegistry(), companySubject);
    expect(research.match.status).toBe("unresolved");
    expect(research.industry.value).toBeNull();
  });

  it("takes the website from a first party source when the signup gave none", () => {
    const research = resolveCompanyResearch(companyExtraction(), companyRegistry(), {
      companyDomain: "example.com",
      companyWebsite: null,
    });
    expect(research.website).toBe("https://example.com");
  });

  it("returns an explicit unresolved result when nothing was found", () => {
    const research = emptyCompanyResearch(new SourceRegistry(null), { companyDomain: null, companyWebsite: null }, "No results.");
    expect(research.match.status).toBe("unresolved");
    expect(research.website).toBeNull();
    expect(research.hiring).toEqual([]);
  });
});
