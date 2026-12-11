import { describe, expect, it } from "vitest";
import { getCompanyDomain, getEmailDomain, isPersonalEmailDomain, isSameOrSubdomain, normalizeWebsite } from "@/lib/leads/email";

describe("email domains", () => {
  it("reads the domain from an address", () => {
    expect(getEmailDomain("ada@Example.com")).toBe("example.com");
    expect(getEmailDomain("not-an-email")).toBeNull();
    expect(getEmailDomain("ada@localhost")).toBeNull();
  });

  it.each(["gmail.com", "Outlook.com", "proton.me", "icloud.com"])("treats %s as a personal mailbox", (domain) => {
    expect(isPersonalEmailDomain(domain)).toBe(true);
  });

  it("does not treat a company domain as personal", () => {
    expect(isPersonalEmailDomain("example.com")).toBe(false);
  });
});

describe("normalizeWebsite", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["  www.Example.com/about?x=1  ", "https://www.example.com"],
    ["http://example.co.uk", "https://example.co.uk"],
  ])("normalises %s", (input, expected) => {
    expect(normalizeWebsite(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "not a website",
    "ftp://example.com",
    "javascript:alert(1)",
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://169.254.169.254/latest/meta-data",
    "https://user:pass@example.com",
    "https://example.com:8443",
    "https://intranet.local",
    "https://[::1]",
  ])("rejects %s", (input) => {
    expect(normalizeWebsite(input)).toBeNull();
  });
});

describe("getCompanyDomain", () => {
  it("prefers the website the person gave", () => {
    expect(getCompanyDomain({ email: "ada@gmail.com", companyWebsite: "https://www.example.com" })).toBe("example.com");
  });

  it("falls back to a work email domain", () => {
    expect(getCompanyDomain({ email: "ada@example.com", companyWebsite: null })).toBe("example.com");
  });

  it("never uses a personal mailbox as the company domain", () => {
    expect(getCompanyDomain({ email: "ada@gmail.com", companyWebsite: null })).toBeNull();
    expect(getCompanyDomain({ email: "ada@outlook.com", companyWebsite: "nonsense" })).toBeNull();
  });
});

describe("isSameOrSubdomain", () => {
  it("matches the domain and its subdomains only", () => {
    expect(isSameOrSubdomain("example.com", "example.com")).toBe(true);
    expect(isSameOrSubdomain("blog.example.com", "example.com")).toBe(true);
    expect(isSameOrSubdomain("www.example.com", "example.com")).toBe(true);
    expect(isSameOrSubdomain("notexample.com", "example.com")).toBe(false);
    expect(isSameOrSubdomain("example.com.evil.test", "example.com")).toBe(false);
  });
});
