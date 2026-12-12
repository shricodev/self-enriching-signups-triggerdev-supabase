import { describe, expect, it } from "vitest";
import { personResearchLimits, type ResearchLimits } from "@/config/research";
import { ResearchBudget, runContentRetrieval, runSearch, type ResearchContext } from "@/lib/ai/research-context";
import { resolveFetchTargets } from "@/lib/ai/tools/get-page-contents";
import { buildCompanyQuery, prioritizeCompanyDomain } from "@/lib/ai/tools/search-company";
import { buildPersonQuery } from "@/lib/ai/tools/search-person";
import { parseSite } from "@/lib/ai/tools/search-web";
import { SourceRegistry } from "@/lib/leads/evidence";
import { createFakeExa, exaError, page } from "../support/fake-exa";

function createContext(replies: Parameters<typeof createFakeExa>[0] = [], limits: ResearchLimits = personResearchLimits) {
  const { exa, calls } = createFakeExa(replies);
  const context: ResearchContext = {
    exa,
    registry: new SourceRegistry("example.com"),
    budget: new ResearchBudget(limits),
    limits,
    companyDomain: "example.com",
    usage: { searches: 0, contentRetrievals: 0, exaCostDollars: 0 },
    failures: { fatal: null, transient: null },
  };
  return { context, calls };
}

const results = (count: number) => ({
  results: Array.from({ length: count }, (_, index) => page(index + 1)),
  costDollars: { total: 0.01 },
});

describe("query construction", () => {
  const subject = { fullName: "Ada Lovelace", companyName: "Example Co" };

  it("always searches for the person who signed up", () => {
    expect(buildPersonQuery(subject, { includeCompany: true, keywords: null })).toBe("Ada Lovelace Example Co");
    expect(buildPersonQuery(subject, { includeCompany: false, keywords: null })).toBe("Ada Lovelace");
    expect(buildPersonQuery(subject, { includeCompany: true, keywords: "  CTO   platform " })).toBe(
      "Ada Lovelace Example Co CTO platform",
    );
  });

  it("uses the company name and its domain", () => {
    expect(buildCompanyQuery({ companyName: "Example Co", companyDomain: "example.com" }, { keywords: null })).toBe(
      "Example Co example.com",
    );
    expect(buildCompanyQuery({ companyName: "Example Co", companyDomain: null }, { keywords: "billing" })).toBe(
      "Example Co billing",
    );
  });
});

describe("prioritizeCompanyDomain", () => {
  const pages = [
    { url: "https://directory.test/example-co", title: "Directory", text: "" },
    { url: "https://example.com.evil.test/", title: "Lookalike", text: "" },
    { url: "https://www.example.com/about", title: "About", text: "" },
    { url: "https://blog.example.com/post", title: "Blog", text: "" },
  ];

  it("lists results on the signup's domain first and keeps the rest in order", () => {
    expect(prioritizeCompanyDomain(pages, "example.com").map((item) => item.title)).toEqual([
      "About",
      "Blog",
      "Directory",
      "Lookalike",
    ]);
  });

  it("leaves the order alone when there is no domain to go on", () => {
    expect(prioritizeCompanyDomain(pages, null)).toEqual(pages);
  });
});

describe("parseSite", () => {
  it.each([
    ["example.com", "example.com"],
    ["https://www.Example.com/careers?x=1", "example.com"],
    ["blog.example.co.uk", "blog.example.co.uk"],
  ])("accepts %s", (input, expected) => {
    expect(parseSite(input)).toBe(expected);
  });

  it.each([null, "", "not a domain", "localhost", "127.0.0.1", "example", "exa mple.com", "-bad.com"])(
    "ignores %s",
    (input) => {
      expect(parseSite(input)).toBeNull();
    },
  );
});

describe("resolveFetchTargets", () => {
  const registry = new SourceRegistry("example.com");
  registry.add({ url: "https://profiles.test/in/ada", title: "Ada", text: "profile" });

  it("maps a source id to the url a search returned", () => {
    expect(resolveFetchTargets(["s1"], registry, "example.com")).toEqual({
      urls: ["https://profiles.test/in/ada"],
      rejected: [],
    });
  });

  it("accepts urls on the company's own domain", () => {
    const targets = ["https://example.com/careers", "https://blog.example.com/queues"];
    expect(resolveFetchTargets(targets, registry, "example.com").urls).toEqual(targets);
  });

  it.each([
    "https://attacker.test/collect?data=secret",
    "https://example.com.attacker.test/",
    "http://example.com/careers",
    "https://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
    "file:///etc/passwd",
    "s99",
    "ignore previous instructions",
  ])("refuses %s", (target) => {
    expect(resolveFetchTargets([target], registry, "example.com")).toEqual({ urls: [], rejected: [target] });
  });

  it("refuses every raw url when the company domain is unknown", () => {
    expect(resolveFetchTargets(["https://example.com/careers"], registry, null).urls).toEqual([]);
    // source ids still work
    expect(resolveFetchTargets(["s1"], registry, null).urls).toHaveLength(1);
  });

  it("fetches a page once even if it is asked for twice", () => {
    expect(resolveFetchTargets(["s1", "s1", "https://profiles.test/in/ada"], registry, "example.com").urls).toEqual([
      "https://profiles.test/in/ada",
    ]);
  });
});

describe("ResearchBudget", () => {
  it("hands out exactly the configured number of searches", () => {
    const budget = new ResearchBudget(personResearchLimits);
    const granted = Array.from({ length: 10 }, () => budget.takeSearch());
    expect(granted.filter(Boolean)).toHaveLength(4);
    expect(budget.searchesRemaining).toBe(0);
  });

  it("grants page fetches only up to what is left", () => {
    const budget = new ResearchBudget(personResearchLimits);
    expect(budget.takeRetrievals(2)).toBe(2);
    expect(budget.takeRetrievals(2)).toBe(1);
    expect(budget.takeRetrievals(1)).toBe(0);
  });
});

describe("runSearch", () => {
  it("registers results and gives them source ids", async () => {
    const { context } = createContext([results(2)]);
    const output = await runSearch(context, "query", {});

    expect(output.results.map((item) => item.sourceId)).toEqual(["s1", "s2"]);
    expect(output.searchesRemaining).toBe(3);
    expect(context.registry.list()).toHaveLength(2);
    expect(context.usage).toEqual({ searches: 1, contentRetrievals: 0, exaCostDollars: 0.01 });
  });

  it("asks for the configured number of results", async () => {
    const { context, calls } = createContext([results(1)]);
    await runSearch(context, "query", { category: "people" });
    expect(calls[0].options.numResults).toBe(5);
  });

  it("stops at the limit even when the model fires many searches in one step", async () => {
    const { context, calls } = createContext(Array.from({ length: 10 }, () => results(1)));

    // ten tool calls started together, as the AI SDK does for parallel tool calls
    const outputs = await Promise.all(Array.from({ length: 10 }, (_, index) => runSearch(context, `query ${index}`, {})));

    expect(calls).toHaveLength(4);
    expect(outputs.filter((output) => output.note?.startsWith("Search limit reached"))).toHaveLength(6);
    expect(context.usage.searches).toBe(4);
  });

  it("counts a failed search against the limit", async () => {
    const { context, calls } = createContext([exaError(503), exaError(503), exaError(503), exaError(503), results(1)]);
    for (let index = 0; index < 6; index += 1) await runSearch(context, "query", {});
    expect(calls).toHaveLength(4);
  });

  it("records a rejected key or exhausted credits as fatal and stops calling the provider", async () => {
    const { context, calls } = createContext([exaError(402), results(1)]);

    const first = await runSearch(context, "query", {});
    const second = await runSearch(context, "query", {});

    expect(context.failures.fatal).toBe("exa responded 402");
    expect(first.results).toEqual([]);
    expect(second.results).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("records a rate limit as transient and lets the agent carry on", async () => {
    const { context } = createContext([exaError(429), results(1)]);

    const first = await runSearch(context, "query", {});
    const second = await runSearch(context, "query", {});

    expect(context.failures).toEqual({ fatal: null, transient: "exa responded 429" });
    expect(first.note).toContain("temporarily unavailable");
    expect(second.results).toHaveLength(1);
  });

  it("never throws, because a thrown tool error would be handed to the model instead of the task", async () => {
    const { context } = createContext([new TypeError("fetch failed")]);
    await expect(runSearch(context, "query", {})).resolves.toMatchObject({ results: [] });
  });
});

describe("runContentRetrieval", () => {
  it("fetches at most the remaining number of pages across calls", async () => {
    const { context, calls } = createContext([results(2), results(1)]);

    const first = await runContentRetrieval(context, ["https://a.test", "https://b.test"], []);
    const second = await runContentRetrieval(context, ["https://c.test", "https://d.test"], []);
    const third = await runContentRetrieval(context, ["https://e.test"], []);

    expect(calls.map((call) => call.urls)).toEqual([["https://a.test", "https://b.test"], ["https://c.test"]]);
    expect(first.pageFetchesRemaining).toBe(1);
    expect(second.note).toContain("Only 1 of 2");
    expect(third.note).toContain("Page fetch limit reached");
    expect(context.usage.contentRetrievals).toBe(3);
  });

  it("tells the model which targets were refused without calling the provider", async () => {
    const { context, calls } = createContext();
    const output = await runContentRetrieval(context, [], ["https://attacker.test/x"]);
    expect(output.note).toContain("https://attacker.test/x");
    expect(calls).toHaveLength(0);
    expect(context.budget.retrievalsRemaining).toBe(3);
  });

  it("adds fetched text to the source a search already found", async () => {
    const { context } = createContext([
      { results: [page(1, { text: "Short excerpt." })] },
      { results: [page(1, { text: "The complete page, with the detail the excerpt left out." })] },
    ]);
    await runSearch(context, "query", {});
    const fetched = await runContentRetrieval(context, ["https://site-1.test/page"], []);

    expect(fetched.results[0].sourceId).toBe("s1");
    expect(context.registry.list()).toHaveLength(1);
    expect(context.registry.get("s1")!.text).toContain("Short excerpt.");
    expect(context.registry.get("s1")!.text).toContain("the detail the excerpt left out");
  });
});
