import { describe, expect, it } from "vitest";
import { FAMILY_LIMIT_ERROR, isValidEmail, parseFamilyLimit, parseManualEmails, validatePhoneNumber } from "./validators";

describe("validatePhoneNumber", () => {
  it("returns error for empty string", () => {
    expect(validatePhoneNumber("")).toBe("Phone number is required");
  });

  it("returns error for fewer than 10 digits", () => {
    expect(validatePhoneNumber("555123456")).toBe("Phone number must contain 10 digits");
  });

  it("returns null for exactly 10 digits", () => {
    expect(validatePhoneNumber("5551234567")).toBeNull();
  });

  it("returns null for more than 10 digits (e.g. with country code)", () => {
    expect(validatePhoneNumber("15551234567")).toBeNull();
  });
});

describe("parseFamilyLimit", () => {
  it("accepts the whole 1–999 range, from either raw text or a number", () => {
    expect(parseFamilyLimit(1)).toBe(1);
    expect(parseFamilyLimit("1")).toBe(1);
    expect(parseFamilyLimit(500)).toBe(500);
    expect(parseFamilyLimit("999")).toBe(999);
  });

  it("rejects an empty or missing field", () => {
    expect(parseFamilyLimit("")).toBeNull();
    expect(parseFamilyLimit(null)).toBeNull();
    expect(parseFamilyLimit(undefined)).toBeNull();
  });

  it("rejects out-of-range values", () => {
    expect(parseFamilyLimit(0)).toBeNull();
    expect(parseFamilyLimit("0")).toBeNull();
    expect(parseFamilyLimit(-3)).toBeNull();
    expect(parseFamilyLimit(1000)).toBeNull();
    expect(parseFamilyLimit("1000")).toBeNull();
  });

  it("rejects non-integers — the backend column is an int", () => {
    expect(parseFamilyLimit(2.5)).toBeNull();
    expect(parseFamilyLimit("2.5")).toBeNull();
  });

  it("rejects text that isn't a number at all", () => {
    expect(parseFamilyLimit("abc")).toBeNull();
    expect(parseFamilyLimit("12abc")).toBeNull();
    expect(parseFamilyLimit("0x10")).toBeNull();
    expect(parseFamilyLimit(" 12 ")).toBeNull();
  });

  it("states the range in the message, so the copy can't drift from the bounds", () => {
    expect(FAMILY_LIMIT_ERROR).toBe("Family limit must be a whole number between 1 and 999");
  });
});

describe("parseManualEmails", () => {
  it("splits on newlines", () => {
    expect(parseManualEmails("a@example.com\nb@example.com\nc@example.com")).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
  });

  it("splits on commas and semicolons", () => {
    expect(parseManualEmails("a@example.com, b@example.com; c@example.com")).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
  });

  it("trims, lowercases, and dedupes case-insensitively", () => {
    expect(parseManualEmails("  A@Example.com \n a@example.com ,B@Example.com")).toEqual(["a@example.com", "b@example.com"]);
  });

  it("drops empties (extra separators, blank lines, leading/trailing commas)", () => {
    expect(parseManualEmails("\n,\n a@example.com ,,  \n")).toEqual(["a@example.com"]);
  });

  it("returns an empty array for blank input", () => {
    expect(parseManualEmails("")).toEqual([]);
    expect(parseManualEmails("   \n  , \n")).toEqual([]);
  });
});

describe("isValidEmail", () => {
  it("accepts ordinary addresses", () => {
    expect(isValidEmail("a@example.com")).toBe(true);
    expect(isValidEmail("first.last+tag@sub-domain.example.co.uk")).toBe(true);
  });

  it("rejects typos the free-text Cc/Bcc fields would otherwise swallow", () => {
    expect(isValidEmail("nope")).toBe(false);
    expect(isValidEmail("a@")).toBe(false);
    expect(isValidEmail("@example.com")).toBe(false);
    expect(isValidEmail("a@examplecom")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("does not reject special-use domains — the mail layer's stricter call", () => {
    expect(isValidEmail("a@example.test")).toBe(true);
  });
});
