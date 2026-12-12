import { describe, expect, it } from "vitest";
import {
  isQuoteInSource,
  isValueInEvidence,
  resolveCitations,
  resolveCitedItems,
  resolveFinding,
  SourceRegistry,
} from "@/lib/leads/evidence";

const fixedNow = () => new Date("2026-12-12T10:00:00.000Z");

function registryWithSources() {
  const registry = new SourceRegistry("example.com", fixedNow);
  const profile = registry.add({
    url: "https://profiles.test/in/ada-lovelace",
    title: "Ada Lovelace - CTO at Example Co",
    text: "Ada Lovelace is the CTO at Example Co, where she leads the platform team. Previously “Staff Engineer” at Initech — 2019 to 2022.",
  });
  const careers = registry.add({
    url: "https://www.example.com/careers",
    title: "Careers at Example Co",
    text: "We are hiring a **Senior Backend Engineer** to own our background job infrastructure.",
  });
  return { registry, profile, careers };
}

describe("SourceRegistry", () => {
  it("hands out short ids in the order sources arrive", () => {
    const { profile, careers } = registryWithSources();
    expect([profile.id, careers.id]).toEqual(["s1", "s2"]);
    expect(profile.retrievedAt).toBe("2026-12-12T10:00:00.000Z");
  });

  it("marks the company's own domain as first party", () => {
    const { profile, careers } = registryWithSources();
    expect(profile.party).toBe("third");
    expect(careers.party).toBe("first");
  });

  it("treats everything as third party when the company domain is unknown", () => {
    const registry = new SourceRegistry(null, fixedNow);
    expect(registry.add({ url: "https://example.com", title: "Example", text: "x" }).party).toBe("third");
  });

  it("keeps one entry per page and merges text fetched later", () => {
    const { registry, careers } = registryWithSources();
    const again = registry.add({
      url: "https://example.com/careers/#open-roles",
      title: "Careers",
      text: "The role is fully remote.",
    });
    expect(again.id).toBe(careers.id);
    expect(registry.list()).toHaveLength(2);
    expect(again.text).toContain("background job infrastructure");
    expect(again.text).toContain("fully remote");
  });

  it("does not duplicate text it already holds", () => {
    const { registry, careers } = registryWithSources();
    const before = careers.text.length;
    registry.add({ url: careers.url, title: null, text: careers.text });
    expect(registry.get(careers.id)!.text.length).toBe(before);
  });

  it("falls back to the hostname when a result has no title", () => {
    const registry = new SourceRegistry(null, fixedNow);
    expect(registry.add({ url: "https://www.blog.test/post", title: null, text: "x" }).title).toBe("blog.test");
  });

  it("leaves the page text out of the stored summaries", () => {
    const { registry } = registryWithSources();
    expect(registry.summaries()[0]).toEqual({
      id: "s1",
      url: "https://profiles.test/in/ada-lovelace",
      title: "Ada Lovelace - CTO at Example Co",
      party: "third",
      retrievedAt: "2026-12-12T10:00:00.000Z",
    });
  });
});

describe("isQuoteInSource", () => {
  const { profile, careers } = registryWithSources();

  it("accepts a verbatim quote", () => {
    expect(isQuoteInSource("Ada Lovelace is the CTO at Example Co", profile.text)).toBe(true);
  });

  it("ignores case, whitespace, typographic quotes, dashes and markdown", () => {
    expect(isQuoteInSource('previously  "staff engineer" at initech - 2019 to 2022', profile.text)).toBe(true);
    expect(isQuoteInSource("hiring a Senior Backend Engineer to own", careers.text)).toBe(true);
  });

  it("accepts a quote joined with an ellipsis when every part is present", () => {
    expect(isQuoteInSource("Ada Lovelace is the CTO ... leads the platform team", profile.text)).toBe(true);
    expect(isQuoteInSource("Ada Lovelace is the CTO … leads the platform team", profile.text)).toBe(true);
  });

  it("rejects a quote when one part is not in the source", () => {
    expect(isQuoteInSource("Ada Lovelace is the CTO ... reports to the board", profile.text)).toBe(false);
  });

  it("rejects a paraphrase", () => {
    expect(isQuoteInSource("Ada Lovelace serves as Chief Technology Officer", profile.text)).toBe(false);
  });

  it("accepts the short structured lines search results contain", () => {
    expect(isQuoteInSource("Employees: 120", "Company: Example Co\nEmployees: 120\nFounded: 2019")).toBe(true);
    expect(isQuoteInSource("Founded: 2019", "Company: Example Co\nEmployees: 120\nFounded: 2019")).toBe(true);
  });

  it("rejects quotes too short to mean anything", () => {
    expect(isQuoteInSource("the", profile.text)).toBe(false);
    expect(isQuoteInSource("CTO at", profile.text)).toBe(false);
    expect(isQuoteInSource("", profile.text)).toBe(false);
  });
});

describe("resolveCitations", () => {
  it("returns the real url and title for a verified citation", () => {
    const { registry } = registryWithSources();
    expect(resolveCitations([{ sourceId: "s1", quote: "Ada Lovelace is the CTO at Example Co" }], registry)).toEqual([
      {
        sourceId: "s1",
        url: "https://profiles.test/in/ada-lovelace",
        title: "Ada Lovelace - CTO at Example Co",
        excerpt: "Ada Lovelace is the CTO at Example Co",
        retrievedAt: "2026-12-12T10:00:00.000Z",
        party: "third",
      },
    ]);
  });

  it("drops citations to sources that were never retrieved", () => {
    const { registry } = registryWithSources();
    expect(resolveCitations([{ sourceId: "s9", quote: "Ada Lovelace is the CTO at Example Co" }], registry)).toEqual([]);
    expect(resolveCitations([{ sourceId: "https://made-up.test", quote: "Ada Lovelace is the CTO" }], registry)).toEqual([]);
  });

  it("drops a real source id paired with a quote from somewhere else", () => {
    const { registry } = registryWithSources();
    expect(resolveCitations([{ sourceId: "s2", quote: "Ada Lovelace is the CTO at Example Co" }], registry)).toEqual([]);
  });

  it("removes duplicates and caps how much evidence one finding carries", () => {
    const { registry } = registryWithSources();
    const quote = { sourceId: "s1", quote: "Ada Lovelace is the CTO at Example Co" };
    expect(resolveCitations([quote, quote, { ...quote, quote: "ADA LOVELACE IS THE CTO AT EXAMPLE CO" }], registry)).toHaveLength(1);

    const many = [
      quote,
      { sourceId: "s1", quote: "she leads the platform team" },
      { sourceId: "s1", quote: "Staff Engineer” at Initech" },
      { sourceId: "s2", quote: "own our background job infrastructure" },
    ];
    expect(resolveCitations(many, registry)).toHaveLength(3);
  });

  it("truncates very long excerpts", () => {
    const registry = new SourceRegistry(null, fixedNow);
    const text = "word ".repeat(200);
    registry.add({ url: "https://long.test", title: "Long", text });
    const [evidence] = resolveCitations([{ sourceId: "s1", quote: text }], registry);
    expect(evidence.excerpt.length).toBeLessThanOrEqual(320);
    expect(evidence.excerpt.endsWith("…")).toBe(true);
  });
});

describe("resolveFinding", () => {
  const cited = (value: string | null, quote: string, basis: "verified" | "estimated" | "inferred" = "verified") => ({
    value,
    confidence: "high" as const,
    basis,
    citations: [{ sourceId: "s1", quote }],
  });

  it("keeps a value whose evidence checks out", () => {
    const { registry } = registryWithSources();
    const finding = resolveFinding(cited("CTO", "Ada Lovelace is the CTO at Example Co"), registry);
    expect(finding).toMatchObject({ value: "CTO", confidence: "high", basis: "verified" });
    expect(finding.evidence).toHaveLength(1);
  });

  it("turns a value with no surviving evidence into unknown", () => {
    const { registry } = registryWithSources();
    expect(resolveFinding(cited("VP of Sales", "she is the VP of Sales at Example Co"), registry)).toEqual({
      value: null,
      confidence: "low",
      basis: "inferred",
      evidence: [],
    });
  });

  it("keeps null as unknown without inventing evidence", () => {
    const { registry } = registryWithSources();
    expect(resolveFinding(cited(null, "Ada Lovelace is the CTO at Example Co"), registry).evidence).toEqual([]);
  });

  it("downgrades a verified value the quote does not actually contain", () => {
    const { registry } = registryWithSources();
    const finding = resolveFinding(cited("Head of Marketing", "she leads the platform team"), registry, {
      valueMustAppear: true,
    });
    expect(finding).toMatchObject({ value: "Head of Marketing", basis: "estimated", confidence: "medium" });
  });

  it("leaves a verified value alone when the quote contains it", () => {
    const { registry } = registryWithSources();
    const finding = resolveFinding(cited("CTO", "Ada Lovelace is the CTO at Example Co"), registry, {
      valueMustAppear: true,
    });
    expect(finding.basis).toBe("verified");
  });
});

describe("isValueInEvidence", () => {
  const excerpt = (text: string) => [
    { sourceId: "s1", url: "", title: "", excerpt: text, retrievedAt: "", party: "third" as const },
  ];

  it("matches on the significant words regardless of filler", () => {
    expect(isValueInEvidence("VP of Engineering", excerpt("Grace Hopper, VP Engineering at Example Co"))).toBe(true);
    expect(isValueInEvidence("VP of Engineering", excerpt("Grace Hopper, VP Sales at Example Co"))).toBe(false);
  });

  it("is false for an empty value", () => {
    expect(isValueInEvidence("", excerpt("anything"))).toBe(false);
  });
});

describe("resolveCitedItems", () => {
  it("keeps only the items that have evidence", () => {
    const { registry } = registryWithSources();
    const items = [
      { role: "Senior Backend Engineer", citations: [{ sourceId: "s2", quote: "hiring a Senior Backend Engineer" }] },
      { role: "Head of Rockets", citations: [{ sourceId: "s2", quote: "hiring a Head of Rockets for our launch team" }] },
      { role: "No citations at all", citations: [] },
    ];
    const resolved = resolveCitedItems(items, registry, (item, evidence) => ({ role: item.role, evidence }));
    expect(resolved.map((item) => item.role)).toEqual(["Senior Backend Engineer"]);
  });
});
