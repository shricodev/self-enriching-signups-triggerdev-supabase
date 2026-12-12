import type { IdentityStatus } from "@/lib/ai/schemas";
import { normalizeForMatch } from "./evidence";

// The research model proposes who the person is. This decides how far that
// proposal can be trusted, using only things code can check: does the name
// match, does the employer match, and does a retrieved source actually put
// that name next to that company.

const rank: Record<IdentityStatus, number> = { unresolved: 0, ambiguous: 1, probable: 2, confirmed: 3 };

const companySuffixes = new Set([
  "inc",
  "incorporated",
  "llc",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "gmbh",
  "ag",
  "sa",
  "bv",
  "plc",
  "pvt",
  "pte",
  "labs",
  "technologies",
  "technology",
  "software",
  "hq",
  "io",
  "ai",
]);

function tokens(text: string): string[] {
  return normalizeForMatch(text)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// First and last name both present, in any order. Middle names, initials and
// extra words on either side are fine.
export function namesMatch(signupName: string, profileName: string | null): boolean {
  if (!profileName) return false;
  const expected = tokens(signupName);
  const found = new Set(tokens(profileName));
  if (expected.length < 2 || found.size === 0) return false;
  const first = expected[0];
  const last = expected[expected.length - 1];
  return found.has(first) && found.has(last);
}

function companyCore(name: string): string[] {
  const all = tokens(name);
  const core = all.filter((token) => !companySuffixes.has(token));
  // "Labs" or "AI" on its own is the whole name, not a suffix to drop
  return core.length > 0 ? core : all;
}

export function companiesMatch(signupCompany: string, profileCompany: string | null): boolean {
  if (!profileCompany) return false;
  const expected = companyCore(signupCompany).join(" ");
  const found = companyCore(profileCompany).join(" ");
  if (!expected || !found) return false;
  return expected === found || ` ${found} `.includes(` ${expected} `) || ` ${expected} `.includes(` ${found} `);
}

export type IdentityInput = {
  signup: { fullName: string; companyName: string; companyDomain: string | null };
  proposed: {
    status: IdentityStatus;
    matchedName: string | null;
    matchedEmployer: string | null;
    candidateCount: number;
  };
  // text of the sources the model cited for the identity, after verification
  sources: { url: string; text: string }[];
};

export type IdentityAssessment = {
  status: IdentityStatus;
  signals: string[];
};

export function assessIdentityMatch({ signup, proposed, sources }: IdentityInput): IdentityAssessment {
  const signals: string[] = [];

  const nameMatched = namesMatch(signup.fullName, proposed.matchedName);
  if (nameMatched) signals.push("name");

  const employerMatched = companiesMatch(signup.companyName, proposed.matchedEmployer);
  if (employerMatched) signals.push("employer");

  const nameTokens = tokens(signup.fullName);
  const lastName = nameTokens[nameTokens.length - 1];
  const company = companyCore(signup.companyName).join(" ");
  const domain = signup.companyDomain?.toLowerCase() ?? null;

  // one source that mentions both the person and the company, rather than two
  // sources that each mention one of them
  const corroborated = sources.some((source) => {
    const text = ` ${tokens(source.text).join(" ")} `;
    const haystack = `${source.url} ${source.text}`.toLowerCase();
    const mentionsPerson = Boolean(lastName) && text.includes(` ${lastName} `);
    const mentionsCompany = (company.length > 0 && text.includes(` ${company} `)) || Boolean(domain && haystack.includes(domain));
    return mentionsPerson && mentionsCompany;
  });
  if (corroborated) signals.push("source links person and company");

  let ceiling: IdentityStatus;
  if (!nameMatched) {
    ceiling = "unresolved";
  } else if (employerMatched && corroborated) {
    ceiling = "confirmed";
  } else if (employerMatched || corroborated) {
    ceiling = "probable";
  } else {
    // right name, nothing tying it to this company
    ceiling = proposed.candidateCount > 1 ? "ambiguous" : "unresolved";
  }

  // several people with the same name and no source that settles it
  if (proposed.candidateCount > 1 && !corroborated && rank[ceiling] > rank.ambiguous) {
    ceiling = "ambiguous";
  }

  const status = rank[proposed.status] <= rank[ceiling] ? proposed.status : ceiling;
  return { status, signals };
}

export function isIdentityEstablished(status: IdentityStatus): boolean {
  return status === "confirmed" || status === "probable";
}
