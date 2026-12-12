import { describe, expect, it } from "vitest";
import type { IdentityStatus } from "@/lib/ai/schemas";
import { assessIdentityMatch, companiesMatch, isIdentityEstablished, namesMatch } from "@/lib/leads/identity";

const signup = { fullName: "Ada Lovelace", companyName: "Example Co", companyDomain: "example.com" };

const linkingSource = {
  url: "https://profiles.test/in/ada-lovelace",
  text: "Ada Lovelace - CTO at Example Co. Leads the platform team.",
};

function assess(
  proposed: Partial<{ status: IdentityStatus; matchedName: string | null; matchedEmployer: string | null; candidateCount: number }>,
  sources = [linkingSource],
  overrides: Partial<{ fullName: string; companyName: string; companyDomain: string | null }> = {},
) {
  return assessIdentityMatch({
    signup: { ...signup, ...overrides },
    proposed: { status: "confirmed", matchedName: "Ada Lovelace", matchedEmployer: "Example Co", candidateCount: 1, ...proposed },
    sources,
  });
}

describe("namesMatch", () => {
  it.each([
    ["Ada Lovelace", "Ada Lovelace"],
    ["ada lovelace", "Ada King Lovelace"],
    ["Ada Lovelace", "Lovelace, Ada"],
    ["José Álvarez", "Jose Alvarez"],
    ["Ada Lovelace", "Dr. Ada Lovelace, PhD"],
  ])("%s matches %s", (a, b) => {
    expect(namesMatch(a, b)).toBe(true);
  });

  it.each([
    ["Ada Lovelace", "Ada Byron"],
    ["Ada Lovelace", "Grace Lovelace"],
    ["Ada Lovelace", null],
    ["Ada Lovelace", ""],
    ["Ada", "Ada Lovelace"],
  ])("%s does not match %s", (a, b) => {
    expect(namesMatch(a, b)).toBe(false);
  });
});

describe("companiesMatch", () => {
  it.each([
    ["Example Co", "Example"],
    ["Example", "Example, Inc."],
    ["Example Labs", "example"],
    ["Acme Robotics", "Acme Robotics GmbH"],
  ])("%s matches %s", (a, b) => {
    expect(companiesMatch(a, b)).toBe(true);
  });

  it.each([
    ["Example Co", "Sample Co"],
    ["Acme Robotics", "Acme Foods"],
    ["Example Co", null],
  ])("%s does not match %s", (a, b) => {
    expect(companiesMatch(a, b)).toBe(false);
  });

  it("does not match one company inside another's name by accident", () => {
    expect(companiesMatch("Sun", "Sunrise Analytics")).toBe(false);
  });
});

describe("assessIdentityMatch", () => {
  it("confirms when name and employer match and one source ties them together", () => {
    expect(assess({})).toEqual({
      status: "confirmed",
      signals: ["name", "employer", "source links person and company"],
    });
  });

  it("never raises the status above what the model proposed", () => {
    expect(assess({ status: "probable" }).status).toBe("probable");
    expect(assess({ status: "unresolved" }).status).toBe("unresolved");
  });

  it("caps at probable when no single source links the person to the company", () => {
    const sources = [{ url: "https://profiles.test/in/ada", text: "Ada Lovelace, engineer and writer." }];
    expect(assess({}, sources).status).toBe("probable");
  });

  it("accepts the company domain as the link", () => {
    const sources = [{ url: "https://example.com/team", text: "Our team: Ada Lovelace, Grace Hopper." }];
    expect(assess({ matchedEmployer: null }, sources).status).toBe("probable");
  });

  it("is unresolved when the name does not match, whatever the model says", () => {
    expect(assess({ matchedName: "Ada Byron" }).status).toBe("unresolved");
    expect(assess({ matchedName: null }).status).toBe("unresolved");
  });

  it("is unresolved for a lone namesake at a different company", () => {
    const sources = [{ url: "https://profiles.test/in/ada", text: "Ada Lovelace - Baker at Sunrise Bakery" }];
    expect(assess({ matchedEmployer: "Sunrise Bakery" }, sources).status).toBe("unresolved");
  });

  it("is ambiguous when several people share the name and nothing ties one to the company", () => {
    const sources = [
      { url: "https://profiles.test/in/ada-1", text: "Ada Lovelace - Baker at Sunrise Bakery" },
      { url: "https://profiles.test/in/ada-2", text: "Ada Lovelace - Nurse at City Hospital" },
    ];
    expect(assess({ matchedEmployer: "Sunrise Bakery", candidateCount: 2 }, sources).status).toBe("ambiguous");
  });

  it("does not trust a claimed employer among several namesakes without a linking source", () => {
    const sources = [{ url: "https://profiles.test/in/ada-1", text: "Ada Lovelace - software engineer" }];
    expect(assess({ candidateCount: 3 }, sources).status).toBe("ambiguous");
  });

  it("still confirms one of several namesakes when a source links them to the company", () => {
    expect(assess({ candidateCount: 3 }).status).toBe("confirmed");
  });

  it("works without a company domain, as for a personal email signup", () => {
    expect(assess({}, [linkingSource], { companyDomain: null }).status).toBe("confirmed");
  });

  it("is unresolved with no sources and no employer", () => {
    expect(assess({ matchedEmployer: null }, []).status).toBe("unresolved");
  });
});

describe("isIdentityEstablished", () => {
  it("only counts confirmed and probable", () => {
    expect(isIdentityEstablished("confirmed")).toBe(true);
    expect(isIdentityEstablished("probable")).toBe(true);
    expect(isIdentityEstablished("ambiguous")).toBe(false);
    expect(isIdentityEstablished("unresolved")).toBe(false);
  });
});
