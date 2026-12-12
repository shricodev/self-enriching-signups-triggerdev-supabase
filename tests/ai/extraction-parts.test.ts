import { describe, expect, it } from "vitest";
import {
  companyExtractionParts,
  companyExtractionSchema,
  personExtractionParts,
  personExtractionSchema,
} from "@/lib/ai/schemas";

// The parts are requested separately and merged, so a field that is in the
// schema but in no part would never be asked for, and one in two parts would
// be answered twice with the second answer winning.
describe.each([
  ["person", personExtractionSchema, personExtractionParts],
  ["company", companyExtractionSchema, companyExtractionParts],
])("%s extraction parts", (_name, schema, parts) => {
  const keys = parts.flatMap((part) => Object.keys(part.shape));

  it("cover every field of the schema", () => {
    expect([...keys].sort()).toEqual(Object.keys(schema.shape).sort());
  });

  it("don't overlap", () => {
    expect(new Set(keys).size).toBe(keys.length);
  });
});
