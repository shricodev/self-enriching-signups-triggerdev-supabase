import type {
  CompanyExtraction,
  CompanyResearch,
  Finding,
  PersonExtraction,
  PersonResearch,
} from "@/lib/ai/schemas";
import { getHostname } from "./email";
import {
  resolveCitations,
  resolveCitedItems,
  resolveFinding,
  unknownFinding,
  type SourceRegistry,
} from "./evidence";
import { assessIdentityMatch, isIdentityEstablished } from "./identity";

// Turns what the model returned into what gets stored. Citations become
// evidence only if the quote is really in the source, and the identity and
// company match are capped by what the code can corroborate itself.

export type PersonSubject = { fullName: string; companyName: string; companyDomain: string | null };

export function resolvePersonResearch(
  extraction: PersonExtraction,
  registry: SourceRegistry,
  subject: PersonSubject,
): PersonResearch {
  const identityEvidence = resolveCitations(extraction.identity.citations, registry);
  const citedSources = [...new Set(identityEvidence.map((item) => item.sourceId))].flatMap((id) => {
    const source = registry.get(id);
    return source ? [{ url: source.url, text: source.text }] : [];
  });

  const assessment = assessIdentityMatch({
    signup: subject,
    proposed: extraction.identity,
    sources: citedSources,
  });
  const established = isIdentityEstablished(assessment.status);

  // without an established identity nobody's career gets attached to this signup
  const keep = <T>(cited: Parameters<typeof resolveFinding<T>>[0], valueMustAppear = false): Finding<T> =>
    established ? resolveFinding<T>(cited, registry, { valueMustAppear }) : unknownFinding<T>();

  return {
    identity: {
      status: assessment.status,
      matchedName: established ? extraction.identity.matchedName : null,
      matchedEmployer: established ? extraction.identity.matchedEmployer : null,
      candidateCount: Math.max(0, Math.round(extraction.identity.candidateCount)),
      reasoning: extraction.identity.reasoning,
      signals: assessment.signals,
      evidence: identityEvidence,
    },
    jobTitle: keep(extraction.jobTitle, true),
    department: keep(extraction.department),
    seniority: keep(extraction.seniority),
    summary: keep(extraction.summary),
    profiles: established
      ? extraction.profiles.flatMap((profile) => {
          const source = registry.get(profile.sourceId);
          return source ? [{ label: profile.label, url: source.url, title: source.title }] : [];
        })
      : [],
    experience: established
      ? resolveCitedItems(extraction.experience, registry, (item, evidence) => ({
          title: item.title,
          company: item.company,
          period: item.period,
          evidence,
        }))
      : [],
    publicWork: established
      ? resolveCitedItems(extraction.publicWork, registry, (item, evidence) => ({
          title: item.title,
          kind: item.kind,
          relevance: item.relevance,
          evidence,
        }))
      : [],
    sources: registry.summaries(),
  };
}

// Result for a person the searches found nothing about. Saves a model call
// and says plainly that the identity is unresolved.
export function emptyPersonResearch(registry: SourceRegistry, reasoning: string): PersonResearch {
  return {
    identity: {
      status: "unresolved",
      matchedName: null,
      matchedEmployer: null,
      candidateCount: 0,
      reasoning,
      signals: [],
      evidence: [],
    },
    jobTitle: unknownFinding(),
    department: unknownFinding(),
    seniority: unknownFinding(),
    summary: unknownFinding(),
    profiles: [],
    experience: [],
    publicWork: [],
    sources: registry.summaries(),
  };
}

export type CompanySubject = { companyDomain: string | null; companyWebsite: string | null };

export function resolveCompanyResearch(
  extraction: CompanyExtraction,
  registry: SourceRegistry,
  subject: CompanySubject,
): CompanyResearch {
  const matchEvidence = resolveCitations(extraction.match.citations, registry);

  // "confirmed" needs a source on the company's own domain. Without one the
  // best the code can vouch for is "probable", whatever the model said.
  let status = extraction.match.status;
  if (matchEvidence.length === 0) status = "unresolved";
  else if (status === "confirmed" && !matchEvidence.some((item) => item.party === "first")) status = "probable";

  const matched = status !== "unresolved";
  const keep = <T>(cited: Parameters<typeof resolveFinding<T>>[0]): Finding<T> =>
    matched ? resolveFinding<T>(cited, registry, { valueMustAppear: false }) : unknownFinding<T>();

  const firstPartySource = registry.list().find((source) => source.party === "first");
  const firstPartyHost = firstPartySource ? getHostname(firstPartySource.url) : null;

  return {
    match: {
      status,
      matchedName: matched ? extraction.match.matchedName : null,
      reasoning: extraction.match.reasoning,
      evidence: matchEvidence,
    },
    website: subject.companyWebsite ?? (firstPartyHost ? `https://${firstPartyHost}` : null),
    overview: keep(extraction.overview),
    industry: keep(extraction.industry),
    employeeRange: keep(extraction.employeeRange),
    businessModel: keep(extraction.businessModel),
    engineeringPresence: keep(extraction.engineeringPresence),
    products: matched
      ? resolveCitedItems(extraction.products, registry, (item, evidence) => ({
          name: item.name,
          description: item.description,
          evidence,
        }))
      : [],
    technologies: matched
      ? resolveCitedItems(extraction.technologies, registry, (item, evidence) => ({ name: item.name, evidence }))
      : [],
    recentDevelopments: matched
      ? resolveCitedItems(extraction.recentDevelopments, registry, (item, evidence) => ({
          summary: item.summary,
          date: item.date,
          evidence,
        }))
      : [],
    hiring: matched
      ? resolveCitedItems(extraction.hiring, registry, (item, evidence) => ({
          role: item.role,
          relevance: item.relevance,
          evidence,
        }))
      : [],
    needSignals: matched
      ? resolveCitedItems(extraction.needSignals, registry, (item, evidence) => ({
          signal: item.signal,
          basis: item.basis,
          evidence,
        }))
      : [],
    sources: registry.summaries(),
  };
}

export function emptyCompanyResearch(
  registry: SourceRegistry,
  subject: CompanySubject,
  reasoning: string,
): CompanyResearch {
  return {
    match: { status: "unresolved", matchedName: null, reasoning, evidence: [] },
    website: subject.companyWebsite,
    overview: unknownFinding(),
    industry: unknownFinding(),
    employeeRange: unknownFinding(),
    businessModel: unknownFinding(),
    engineeringPresence: unknownFinding(),
    products: [],
    technologies: [],
    recentDevelopments: [],
    hiring: [],
    needSignals: [],
    sources: registry.summaries(),
  };
}
