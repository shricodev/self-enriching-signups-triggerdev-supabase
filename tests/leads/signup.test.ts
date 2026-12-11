import { describe, expect, it } from "vitest";
import { getSignupFieldErrors, signupSchema } from "@/lib/leads/signup";

const valid = {
  fullName: "Ada Lovelace",
  email: "ada@example.com",
  companyName: "Example Co",
  companyWebsite: "example.com",
  useCase: "We need reliable background jobs for our billing pipeline.",
};

describe("signupSchema", () => {
  it("normalises a valid signup", () => {
    const result = signupSchema.parse({
      ...valid,
      fullName: "  Ada   Lovelace ",
      email: " Ada@Example.COM ",
      companyWebsite: "www.example.com/pricing",
    });
    expect(result).toEqual({
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      companyName: "Example Co",
      companyWebsite: "https://www.example.com",
      useCase: valid.useCase,
    });
  });

  it("treats a blank website as not provided", () => {
    expect(signupSchema.parse({ ...valid, companyWebsite: "  " }).companyWebsite).toBeNull();
    expect(signupSchema.parse({ ...valid, companyWebsite: undefined }).companyWebsite).toBeNull();
  });

  it("reports one message per invalid field", () => {
    const result = signupSchema.safeParse({
      fullName: "A",
      email: "nope",
      companyName: "",
      companyWebsite: "http://localhost",
      useCase: "short",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(Object.keys(getSignupFieldErrors(result.error)).sort()).toEqual([
      "companyName",
      "companyWebsite",
      "email",
      "fullName",
      "useCase",
    ]);
  });

  it("rejects input longer than the database allows", () => {
    expect(signupSchema.safeParse({ ...valid, useCase: "x".repeat(2001) }).success).toBe(false);
    expect(signupSchema.safeParse({ ...valid, fullName: "x".repeat(121) }).success).toBe(false);
  });
});
