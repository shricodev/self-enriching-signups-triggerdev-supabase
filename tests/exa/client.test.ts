import { describe, expect, it } from "vitest";
import { classifyExaError, describeEntity, describeExaError, getExaContents, searchExa, toPage } from "@/lib/exa/client";
import { createFakeExa, exaError, page } from "../support/fake-exa";

describe("describeEntity", () => {
  it("keeps a person's name and work history", () => {
    const text = describeEntity({
      type: "person",
      properties: {
        name: "Ada Lovelace",
        location: "London, United Kingdom",
        workHistory: [
          { title: "CTO", company: { name: "Example Co" }, dates: { from: "2021-03-01", to: null } },
          { title: "Staff Engineer", company: { name: "Initech" }, dates: { from: "2019-01-01", to: "2021-02-01" } },
        ],
        educationHistory: [{ degree: "BSc", institution: { name: "Some University" } }],
      },
    });
    expect(text).toBe(
      "Name: Ada Lovelace\nRole: CTO at Example Co (2021-03 to present)\nRole: Staff Engineer at Initech (2019-01 to 2021-02)",
    );
  });

  it("leaves out a person's location and education", () => {
    const text = describeEntity({
      type: "person",
      properties: { name: "Ada Lovelace", location: "London", educationHistory: [{ degree: "BSc" }] },
    });
    expect(text).toBe("Name: Ada Lovelace");
  });

  it("describes a company", () => {
    const text = describeEntity({
      type: "company",
      properties: {
        name: "Example Co",
        description: "Billing software",
        foundedYear: 2019,
        workforce: { total: 120 },
        headquarters: { city: "Berlin", country: "Germany", address: "1 Example Street" },
        financials: { fundingTotal: 25000000 },
      },
    });
    expect(text).toBe(
      "Company: Example Co\nDescription: Billing software\nFounded: 2019\nEmployees: 120\nHeadquarters: Berlin, Germany\nTotal funding: $25000000",
    );
  });

  it("returns null for an entity with nothing usable", () => {
    expect(describeEntity({ type: "person", properties: null })).toBeNull();
    expect(describeEntity({ type: "something-new", properties: { name: "x" } })).toBeNull();
  });
});

describe("toPage", () => {
  it("joins entity data, highlights and text into the one string the model reads", () => {
    const result = toPage(
      {
        url: "https://profiles.test/in/ada",
        title: "Ada Lovelace",
        text: "Ada leads the platform team.",
        highlights: ["CTO at Example Co since 2021", "Ada leads the platform team."],
        entities: [{ type: "person", properties: { name: "Ada Lovelace" } }],
      },
      1500,
    );
    // the second highlight is already part of the text and is not repeated
    expect(result.text).toBe("Name: Ada Lovelace\n\nCTO at Example Co since 2021\n\nAda leads the platform team.");
  });

  it("copes with a result that has no content", () => {
    expect(toPage({ url: "https://empty.test", title: null }, 1500)).toEqual({
      url: "https://empty.test",
      title: null,
      text: "",
    });
  });
});

describe("searchExa", () => {
  it("passes the category and result count and reads back the cost", async () => {
    const { exa, calls } = createFakeExa([{ results: [page(1), page(2)], costDollars: { total: 0.012 } }]);
    const response = await searchExa(exa, "Ada Lovelace Example Co", { category: "people", numResults: 5 });

    expect(calls[0].query).toBe("Ada Lovelace Example Co");
    expect(calls[0].options).toMatchObject({ type: "auto", category: "people", numResults: 5 });
    expect(response.pages).toHaveLength(2);
    expect(response.costDollars).toBe(0.012);
  });

  it("only sends filters the caller asked for", async () => {
    const { exa, calls } = createFakeExa();
    await searchExa(exa, "example engineering blog", { numResults: 5, includeDomains: ["example.com"] });
    expect(calls[0].options.includeDomains).toEqual(["example.com"]);
    expect(calls[0].options).not.toHaveProperty("category");
    // filters the people category rejects are never sent
    expect(calls[0].options).not.toHaveProperty("excludeDomains");
    expect(calls[0].options).not.toHaveProperty("startPublishedDate");
  });
});

describe("getExaContents", () => {
  it("drops pages that came back without text", async () => {
    const { exa } = createFakeExa([{ results: [page(1), page(2, { text: "" })] }]);
    const response = await getExaContents(exa, ["https://site-1.test/page", "https://site-2.test/page"]);
    expect(response.pages.map((item) => item.url)).toEqual(["https://site-1.test/page"]);
    expect(response.costDollars).toBe(0);
  });
});

describe("classifyExaError", () => {
  it.each([400, 401, 402, 403, 404])("treats %i as fatal", (status) => {
    expect(classifyExaError(exaError(status))).toBe("fatal");
  });

  it.each([408, 429, 500, 502, 503])("treats %i as retryable", (status) => {
    expect(classifyExaError(exaError(status))).toBe("retryable");
  });

  it("treats network errors as retryable", () => {
    expect(classifyExaError(new TypeError("fetch failed"))).toBe("retryable");
  });

  it("describes errors without passing on their message", () => {
    expect(describeExaError(exaError(402))).toBe("exa responded 402");
    expect(describeExaError(new TypeError("fetch failed: secret in url"))).toBe("exa request failed: TypeError");
  });
});
