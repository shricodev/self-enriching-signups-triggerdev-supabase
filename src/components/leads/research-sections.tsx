import { ExternalLink } from "lucide-react";
import { criterionKeys, criterionLabels } from "@/config/ideal-customer-profile";
import type {
  CompanyResearch,
  Evidence,
  Finding,
  PersonResearch,
  Qualification,
  SourceSummary,
} from "@/lib/ai/schemas";
import { hostnameOf, safeHref } from "@/lib/format";
import {
  BasisBadge,
  ClassificationBadge,
  CompanyMatchBadge,
  ConfidenceBadge,
  IdentityBadge,
  ScoreValue,
  SignalKindBadge,
} from "./badges";

// Everything on this page that came from research is rendered as text.
// Nothing is ever passed to dangerouslySetInnerHTML, and links only render
// for http(s) URLs.

export function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = `section-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <h2 id={id} className="text-sm font-medium">
          {title}
        </h2>
        {aside}
      </div>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

function ExternalAnchor({ url, children, className }: { url: string; children: React.ReactNode; className?: string }) {
  const href = safeHref(url);
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={`underline decoration-border underline-offset-4 hover:decoration-foreground ${className ?? ""}`}
    >
      {children}
      <ExternalLink className="ml-1 inline size-3 align-[-1px] text-muted-foreground" aria-label="(opens in a new tab)" />
    </a>
  );
}

export function EvidenceList({ evidence }: { evidence: Evidence[] }) {
  if (evidence.length === 0) return null;
  return (
    <ul className="mt-2 grid gap-2">
      {evidence.map((item, index) => (
        <li key={`${item.sourceId}-${index}`} className="border-l-2 pl-3 text-sm">
          <q className="text-muted-foreground">{item.excerpt}</q>
          <div className="mt-0.5 text-xs">
            {item.party === "signup" ? (
              <span className="text-muted-foreground">From the signup form</span>
            ) : (
              <>
                <ExternalAnchor url={item.url}>{item.title}</ExternalAnchor>
                <span className="text-muted-foreground">
                  {" · "}
                  {hostnameOf(item.url)}
                  {item.party === "first" ? " · company's own site" : ""}
                </span>
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Unknown({ children = "Unknown" }: { children?: React.ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

function FindingRow<T>({
  label,
  finding,
  format = (value) => String(value),
}: {
  label: string;
  finding: Finding<T>;
  format?: (value: T) => string;
}) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0">
        {finding.value === null ? (
          <Unknown>Not found in the sources</Unknown>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <span className="min-w-0 text-sm break-words">{format(finding.value)}</span>
              <BasisBadge basis={finding.basis} />
              <ConfidenceBadge confidence={finding.confidence} />
            </div>
            <EvidenceList evidence={finding.evidence} />
          </>
        )}
      </dd>
    </div>
  );
}

function ItemList<T extends { evidence: Evidence[] }>({
  label,
  items,
  empty,
  render,
}: {
  label: string;
  items: T[];
  empty: string;
  render: (item: T) => React.ReactNode;
}) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0">
        {items.length === 0 ? (
          <Unknown>{empty}</Unknown>
        ) : (
          <ul className="grid gap-4">
            {items.map((item, index) => (
              <li key={index} className="text-sm">
                {render(item)}
                <EvidenceList evidence={item.evidence} />
              </li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  );
}

const seniorityLabels: Record<string, string> = {
  founder: "Founder",
  executive: "Executive",
  director: "Director",
  manager: "Manager",
  senior_ic: "Senior individual contributor",
  ic: "Individual contributor",
  other: "Other",
};

export function QualificationSection({ qualification }: { qualification: Qualification }) {
  const coverage = Math.round(qualification.coverage * 100);
  return (
    <Section
      title="Lead qualification"
      aside={
        <div className="flex flex-wrap gap-1.5">
          <ClassificationBadge classification={qualification.classification} />
          <ConfidenceBadge confidence={qualification.confidence} label="research confidence" />
        </div>
      }
    >
      <div className="grid gap-6">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <div>
            <p className="text-xs text-muted-foreground">Fit score</p>
            <p className="mt-0.5 font-mono text-4xl font-medium tabular-nums">
              {qualification.score ?? "-"}
              {qualification.score !== null ? <span className="text-base text-muted-foreground"> / 100</span> : null}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Evidence coverage</p>
            <p className="mt-0.5 font-mono text-lg tabular-nums">{coverage}%</p>
          </div>
          {qualification.score === null && qualification.preliminaryScore !== null ? (
            <p className="max-w-sm text-sm text-muted-foreground">
              The criteria with evidence average {qualification.preliminaryScore}, but they cover too little of the
              profile to show as a score.
            </p>
          ) : null}
        </div>

        {qualification.classificationReasons.length > 0 ? (
          <ul className="grid gap-1 text-sm text-muted-foreground">
            {qualification.classificationReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}

        <div>
          <h3 className="text-sm font-medium">Score breakdown</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            The model scores each criterion from the research. The fit score is calculated from these four numbers and
            their weights; criteria without evidence are left out rather than counted as zero.
          </p>
          <ul className="mt-3 divide-y rounded-md border">
            {criterionKeys.map((key) => {
              const criterion = qualification.criteria[key];
              return (
                <li key={key} className="px-3 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-medium">{criterionLabels[key]}</span>
                    <span className="text-xs text-muted-foreground">weight {Math.round(criterion.weight * 100)}%</span>
                    <span className="ml-auto flex items-center gap-3 text-sm">
                      {criterion.score === null ? (
                        <Unknown>Unknown</Unknown>
                      ) : (
                        <>
                          <span>
                            <ScoreValue score={criterion.score} />
                            <span className="text-muted-foreground"> / 100</span>
                          </span>
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            +{criterion.contribution ?? 0} pts
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  {criterion.score !== null ? (
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <div className="h-full rounded-full bg-foreground/70" style={{ width: `${criterion.score}%` }} />
                    </div>
                  ) : null}
                  <p className="mt-2 text-sm text-muted-foreground">{criterion.reasoning}</p>
                  <EvidenceList evidence={criterion.evidence} />
                </li>
              );
            })}
          </ul>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <h3 className="text-sm font-medium">Reasoning</h3>
            <p className="mt-1 text-sm text-muted-foreground">{qualification.reasoning}</p>
          </div>
          <div>
            <h3 className="text-sm font-medium">Recommended next step</h3>
            <p className="mt-1 text-sm text-muted-foreground">{qualification.recommendedNextStep}</p>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-medium">Potential buying signals</h3>
          {qualification.buyingSignals.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">None found in the research.</p>
          ) : (
            <ul className="mt-2 grid gap-3">
              {qualification.buyingSignals.map((signal, index) => (
                <li key={index} className="text-sm">
                  <div className="flex flex-wrap items-start gap-2">
                    <span className="min-w-0">{signal.signal}</span>
                    <SignalKindBadge kind={signal.kind} />
                  </div>
                  <EvidenceList evidence={signal.evidence} />
                </li>
              ))}
            </ul>
          )}
        </div>

        {qualification.conflicts.length > 0 ? (
          <div className="rounded-md border border-violet-200 bg-violet-50 px-3 py-2.5">
            <h3 className="text-sm font-medium text-violet-900">Conflicting evidence</h3>
            <ul className="mt-1 grid list-disc gap-1 pl-4 text-sm text-violet-900">
              {qualification.conflicts.map((conflict) => (
                <li key={conflict}>{conflict}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {qualification.caveats.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">Worth checking</h3>
            <ul className="mt-1 grid list-disc gap-1 pl-4 text-sm text-muted-foreground">
              {qualification.caveats.map((caveat) => (
                <li key={caveat}>{caveat}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

export function PersonSection({ person }: { person: PersonResearch }) {
  const established = person.identity.status === "confirmed" || person.identity.status === "probable";
  return (
    <Section title="Person research" aside={<IdentityBadge status={person.identity.status} />}>
      <div className="grid gap-4">
        <div className="text-sm">
          <p className="text-muted-foreground">{person.identity.reasoning}</p>
          {person.identity.signals.length > 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">Checked in code: {person.identity.signals.join(", ")}.</p>
          ) : null}
          <EvidenceList evidence={person.identity.evidence} />
        </div>

        {established ? (
          <dl className="divide-y border-t pt-4">
            <FindingRow label="Job title" finding={person.jobTitle} />
            <FindingRow label="Department" finding={person.department} />
            <FindingRow label="Seniority" finding={person.seniority} format={(value) => seniorityLabels[value] ?? value} />
            <FindingRow label="Summary" finding={person.summary} />
            <ItemList
              label="Experience"
              items={person.experience}
              empty="None found in the sources"
              render={(item) => (
                <>
                  {item.title} at {item.company}
                  {item.period ? <span className="text-muted-foreground"> · {item.period}</span> : null}
                </>
              )}
            />
            <ItemList
              label="Articles and talks"
              items={person.publicWork}
              empty="None found that relate to the product"
              render={(item) => (
                <>
                  {item.title}
                  <span className="block text-muted-foreground">{item.relevance}</span>
                </>
              )}
            />
            <div className="grid gap-1 py-3 last:pb-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
              <dt className="text-sm text-muted-foreground">Public profiles</dt>
              <dd className="text-sm">
                {person.profiles.length === 0 ? (
                  <Unknown>None found</Unknown>
                ) : (
                  <ul className="grid gap-1">
                    {person.profiles.map((profile) => (
                      <li key={profile.url}>
                        <ExternalAnchor url={profile.url}>{profile.label}</ExternalAnchor>
                        <span className="text-muted-foreground"> · {hostnameOf(profile.url)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="rounded-md border bg-muted/40 px-3 py-2.5 text-sm text-muted-foreground">
            The sources don&apos;t tie one person to this signup, so no role or career details are shown. This is not a
            sign of a poor fit: the person criterion is left out of the score.
          </p>
        )}
      </div>
    </Section>
  );
}

export function CompanySection({ company }: { company: CompanyResearch }) {
  const matched = company.match.status !== "unresolved";
  const website = safeHref(company.website);
  return (
    <Section title="Company research" aside={<CompanyMatchBadge status={company.match.status} />}>
      <div className="grid gap-4">
        <div className="text-sm">
          <p className="text-muted-foreground">{company.match.reasoning}</p>
          <EvidenceList evidence={company.match.evidence} />
        </div>

        {matched ? (
          <dl className="divide-y border-t pt-4">
            <div className="grid gap-1 pb-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
              <dt className="text-sm text-muted-foreground">Website</dt>
              <dd className="text-sm">
                {website ? <ExternalAnchor url={website}>{hostnameOf(website)}</ExternalAnchor> : <Unknown />}
              </dd>
            </div>
            <FindingRow label="Overview" finding={company.overview} />
            <FindingRow label="Industry" finding={company.industry} />
            <FindingRow label="Employees" finding={company.employeeRange} />
            <FindingRow label="Business model" finding={company.businessModel} />
            <FindingRow label="Engineering" finding={company.engineeringPresence} />
            <ItemList
              label="Products"
              items={company.products}
              empty="None found in the sources"
              render={(item) => (
                <>
                  {item.name}
                  <span className="block text-muted-foreground">{item.description}</span>
                </>
              )}
            />
            <ItemList
              label="Technologies"
              items={company.technologies}
              empty="None publicly documented"
              render={(item) => item.name}
            />
            <ItemList
              label="Recent developments"
              items={company.recentDevelopments}
              empty="None found"
              render={(item) => (
                <>
                  {item.summary}
                  {item.date ? <span className="text-muted-foreground"> · {item.date}</span> : null}
                </>
              )}
            />
            <ItemList
              label="Hiring"
              items={company.hiring}
              empty="No relevant open roles found"
              render={(item) => (
                <>
                  {item.role}
                  <span className="block text-muted-foreground">{item.relevance}</span>
                </>
              )}
            />
            <ItemList
              label="Signs of need"
              items={company.needSignals}
              empty="None found"
              render={(item) => (
                <span className="flex flex-wrap items-start gap-2">
                  <span className="min-w-0">{item.signal}</span>
                  <BasisBadge basis={item.basis} />
                </span>
              )}
            />
          </dl>
        ) : (
          <p className="rounded-md border bg-muted/40 px-3 py-2.5 text-sm text-muted-foreground">
            The sources couldn&apos;t be tied to this company, so nothing about it is shown. The company criteria are
            left out of the score rather than counted against the lead.
          </p>
        )}
      </div>
    </Section>
  );
}

export function SourcesSection({ sources }: { sources: SourceSummary[] }) {
  // person and company research can both land on the same page
  const unique = [...new Map(sources.map((source) => [source.url, source])).values()];
  return (
    <Section title="Sources" aside={<span className="text-xs text-muted-foreground">{unique.length} retrieved</span>}>
      {unique.length === 0 ? (
        <p className="text-sm text-muted-foreground">The searches returned nothing.</p>
      ) : (
        <ul className="grid gap-2">
          {unique.map((source) => (
            <li key={source.url} className="min-w-0 text-sm">
              <ExternalAnchor url={source.url} className="break-words">
                {source.title}
              </ExternalAnchor>
              <span className="block text-xs text-muted-foreground">
                {hostnameOf(source.url)}
                {source.party === "first" ? " · company's own site" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        Every link above was returned by a search during this enrichment. Quotes on this page were checked against the
        retrieved text before being stored.
      </p>
    </Section>
  );
}
