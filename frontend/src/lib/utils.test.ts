import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chooseSlipColumns,
  clearPendingClaimFamilyId,
  formatApiError,
  formatDateTime,
  formatDay,
  formatEmailStatus,
  fromDatetimeLocalValue,
  getApprovalStatusRowClass,
  getPendingClaimFamilyId,
  getWishSubmitAction,
  humanize,
  isExpiredInvite,
  isFamilyAdminApproved,
  isFamilyLocked,
  normalizeKeyOrder,
  normalizePayload,
  normalizeUpdatePayload,
  nowDate,
  parseNonNegativeInt,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
  sanitizeNonNegativeInt,
  setPendingClaimFamilyId,
  toDatetimeLocalValue,
} from "./utils";

describe("formatDateTime", () => {
  it("formats a valid ISO datetime string", () => {
    const result = formatDateTime("2025-02-15T14:30:00Z");
    expect(result).not.toBe("—");
    expect(result).toContain("2025");
  });

  it("returns em-dash for null input", () => {
    expect(formatDateTime(null)).toBe("—");
  });

  it("returns em-dash for undefined input", () => {
    expect(formatDateTime(undefined)).toBe("—");
  });

  it("returns em-dash for empty string", () => {
    expect(formatDateTime("")).toBe("—");
  });
});

describe("formatDay", () => {
  it("formats a date-only ISO string from its components (local day)", () => {
    const result = formatDay("2026-12-15");
    expect(result).not.toBe("—");
    expect(result).toContain("2026");
    // Same local-day construction as the implementation contract
    expect(result).toBe(new Date(2026, 11, 15).toLocaleDateString(undefined, { dateStyle: "medium" }));
  });

  it("does not shift the day in western timezones (naive new Date(str) would)", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      // Sanity: the naive parse lands on the previous day in LA time
      expect(new Date("2026-12-15").toLocaleDateString(undefined, { dateStyle: "medium" })).toContain("14");
      expect(formatDay("2026-12-15")).toContain("15");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns em-dash for empty values", () => {
    expect(formatDay(null)).toBe("—");
    expect(formatDay(undefined)).toBe("—");
    expect(formatDay("")).toBe("—");
  });
});

describe("formatEmailStatus", () => {
  it("returns Sent for sent status", () => {
    expect(formatEmailStatus("sent", null)).toBe("Sent");
  });

  it("returns Failed with the reason for failed status", () => {
    expect(formatEmailStatus("failed", "SMTP error: connection refused")).toBe("Failed — SMTP error: connection refused");
  });

  it("returns Failed without a reason when none is available", () => {
    expect(formatEmailStatus("failed", null)).toBe("Failed");
    expect(formatEmailStatus("failed", undefined)).toBe("Failed");
  });

  it("returns Reset (not counted) for reset status", () => {
    expect(formatEmailStatus("reset", null)).toBe("Reset (not counted)");
  });
});

describe("humanize", () => {
  it("capitalises first letter of a string", () => {
    expect(humanize("first_name")).toBe("First_name");
  });

  it("handles already capitalised strings", () => {
    expect(humanize("Hello")).toBe("Hello");
  });

  it("returns empty string for falsy input", () => {
    expect(humanize("")).toBe("");
    expect(humanize(null)).toBe("");
    expect(humanize(undefined)).toBe("");
  });
});

describe("sanitizeNonNegativeInt", () => {
  it('keeps plain digit strings (including "0") with the default minimum', () => {
    expect(sanitizeNonNegativeInt("0")).toBe("0");
    expect(sanitizeNonNegativeInt(0)).toBeUndefined(); // number, not the input's string form
    expect(sanitizeNonNegativeInt("7")).toBe("7");
  });

  it("drops non-digit and non-string values", () => {
    expect(sanitizeNonNegativeInt("-5")).toBeUndefined();
    expect(sanitizeNonNegativeInt("3.5")).toBeUndefined();
    expect(sanitizeNonNegativeInt("abc")).toBeUndefined();
    expect(sanitizeNonNegativeInt(7)).toBeUndefined();
    expect(sanitizeNonNegativeInt(null)).toBeUndefined();
  });

  it("enforces a caller-supplied minimum (public browse requires >= 1)", () => {
    expect(sanitizeNonNegativeInt("0", 1)).toBeUndefined();
    expect(sanitizeNonNegativeInt("00", 1)).toBeUndefined();
    expect(sanitizeNonNegativeInt("1", 1)).toBe("1");
    expect(sanitizeNonNegativeInt("01", 1)).toBe("01");
    expect(sanitizeNonNegativeInt("2", 1)).toBe("2");
  });
});

describe("parseNonNegativeInt", () => {
  it('parses plain digit strings (including "0") to numbers with the default minimum', () => {
    expect(parseNonNegativeInt("0")).toBe(0);
    expect(parseNonNegativeInt("7")).toBe(7);
    expect(parseNonNegativeInt("01")).toBe(1);
  });

  it("returns undefined for negative, decimal, non-string, and empty values", () => {
    expect(parseNonNegativeInt("-5")).toBeUndefined();
    expect(parseNonNegativeInt("3.5")).toBeUndefined();
    expect(parseNonNegativeInt("abc")).toBeUndefined();
    expect(parseNonNegativeInt(7)).toBeUndefined();
    expect(parseNonNegativeInt(null)).toBeUndefined();
    expect(parseNonNegativeInt("")).toBeUndefined();
  });

  it("enforces a caller-supplied minimum (public browse requires >= 1)", () => {
    expect(parseNonNegativeInt("0", 1)).toBeUndefined();
    expect(parseNonNegativeInt("00", 1)).toBeUndefined();
    expect(parseNonNegativeInt("1", 1)).toBe(1);
    expect(parseNonNegativeInt("2", 1)).toBe(2);
  });
});

describe("normalizeKeyOrder", () => {
  const defs = [
    { key: "name" },
    { key: "family_limit" },
    { key: "phone_number" },
    { key: "pickup_window" },
    { key: "family_invite_code" },
    { key: "approval_status" },
    { key: "approved_by_admin_name" },
    { key: "approved_at" },
    { key: "created_at" },
  ];

  it("returns registry order for empty or non-array input", () => {
    expect(normalizeKeyOrder([], defs)).toEqual(defs.map((d) => d.key));
    expect(normalizeKeyOrder(undefined, defs)).toEqual(defs.map((d) => d.key));
    expect(normalizeKeyOrder("garbage", defs)).toEqual(defs.map((d) => d.key));
    expect(normalizeKeyOrder(42, defs)).toEqual(defs.map((d) => d.key));
  });

  it("keeps stored order for valid keys", () => {
    expect(normalizeKeyOrder(["created_at", "name", "family_limit"], defs)).toEqual([
      "created_at",
      "name",
      "family_limit",
      "phone_number",
      "pickup_window",
      "family_invite_code",
      "approval_status",
      "approved_by_admin_name",
      "approved_at",
    ]);
  });

  it("drops unknown keys and duplicates", () => {
    expect(normalizeKeyOrder(["name", "nonexistent_field", "name", 7, null, "family_limit"], defs)).toEqual([
      "name",
      "family_limit",
      "phone_number",
      "pickup_window",
      "family_invite_code",
      "approval_status",
      "approved_by_admin_name",
      "approved_at",
      "created_at",
    ]);
  });

  it("appends missing keys at the end in registry order", () => {
    expect(normalizeKeyOrder(["family_limit"], defs)).toEqual([
      "family_limit",
      "name",
      "phone_number",
      "pickup_window",
      "family_invite_code",
      "approval_status",
      "approved_by_admin_name",
      "approved_at",
      "created_at",
    ]);
  });

  it("returns an empty order for an empty registry", () => {
    expect(normalizeKeyOrder(["anything"], [])).toEqual([]);
  });
});

describe("normalizePayload", () => {
  it("converts empty strings to null on nullable fields", () => {
    const input = { family_name: "Smith", bio: "", address: "", note: "" };
    const result = normalizePayload(input);
    expect(result.bio).toBeNull();
    expect(result.note).toBeNull();
    expect(result.family_name).toBe("Smith");
    // address is required (never nullable) — empty string stays as-is
    expect(result.address).toBe("");
  });

  it("leaves non-empty strings untouched", () => {
    const input = { bio: "Hello", address: "123 Main", note: "Dr" };
    const result = normalizePayload(input);
    expect(result.bio).toBe("Hello");
    expect(result.address).toBe("123 Main");
    expect(result.note).toBe("Dr");
  });

  it("leaves null values as-is", () => {
    const input = { bio: null, note: null };
    const result = normalizePayload(input);
    expect(result.bio).toBeNull();
    expect(result.note).toBeNull();
  });

  it("ignores non-nullable fields with empty strings", () => {
    const input = { family_name: "", given_name: "", name: "" };
    const result = normalizePayload(input);
    expect(result.family_name).toBe("");
    expect(result.given_name).toBe("");
    expect(result.name).toBe("");
  });

  it("returns a new object (does not mutate input)", () => {
    const input = { bio: "", note: "" };
    normalizePayload(input);
    expect(input.bio).toBe("");
    expect(input.note).toBe("");
  });

  it("handles objects without any nullable fields", () => {
    const input = { name: "Test", family_limit: 5 };
    const result = normalizePayload(input);
    expect(result).toEqual({ name: "Test", family_limit: 5 });
  });
});

describe("normalizeUpdatePayload", () => {
  it("sends empty string for a cleared nullable field", () => {
    const original = { family_name: "Smith", bio: "Hello world", address: "123 Main" };
    const form = { family_name: "Smith", bio: "", address: "" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.bio).toBe("");
    expect(result.address).toBe("");
    expect(result.family_name).toBeUndefined(); // unchanged
  });

  it("omits unchanged nullable fields that were originally null", () => {
    const original = { family_name: "Smith", bio: null as string | null, address: null as string | null };
    const form = { family_name: "Smith", bio: "", address: "" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.bio).toBeUndefined();
    expect(result.address).toBeUndefined();
    expect(result.family_name).toBeUndefined();
  });

  it("omits unchanged nullable fields when the form state retains null", () => {
    const original = { family_name: "Smith", bio: null as string | null, address: null as string | null };
    const form = { family_name: "Smith Updated", bio: null as string | null, address: null as string | null };
    const result = normalizeUpdatePayload(form, original);
    expect(result.bio).toBeUndefined();
    expect(result.address).toBeUndefined();
    expect(result.family_name).toBe("Smith Updated");
  });

  it("includes changed non-nullable fields", () => {
    const original = { family_name: "Smith", contact_name: "John" };
    const form = { family_name: "Jones", contact_name: "John" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.family_name).toBe("Jones");
    expect(result.contact_name).toBeUndefined();
  });

  it("handles mixed scenarios", () => {
    const original = { family_name: "Smith", bio: "Old bio", address: null as string | null, phone_number: "555" };
    const form = { family_name: "Smith", bio: "", address: "", phone_number: "555-1234" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.family_name).toBeUndefined(); // unchanged
    expect(result.bio).toBe(""); // cleared
    expect(result.address).toBeUndefined(); // was null, still empty
    expect(result.phone_number).toBe("555-1234"); // changed (no longer nullable, still diff-tracked)
  });

  it("returns empty object when nothing changed", () => {
    const original = { name: "Test", bio: "Hello" };
    const form = { name: "Test", bio: "Hello" };
    const result = normalizeUpdatePayload(form, original);
    expect(result).toEqual({});
  });

  it("handles numeric fields", () => {
    const original = { age: 10, family_limit: 5 };
    const form = { age: 12, family_limit: 5 };
    const result = normalizeUpdatePayload(form, original);
    expect(result.age).toBe(12);
    expect(result.family_limit).toBeUndefined();
  });

  it("omits fields not present in formData", () => {
    const original = { name: "Test", bio: "Hello" };
    const form = { name: "Test", bio: "" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.name).toBeUndefined();
    expect(result.bio).toBe("");
  });

  it("treats same-instant datetimes as unchanged despite format differences", () => {
    const original = { family_name: "Smith", pickup_window: "2025-02-15T14:30:00+00:00" };
    const form = { family_name: "Smith", pickup_window: "2025-02-15T14:30:00Z" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.pickup_window).toBeUndefined(); // same instant, different format
    expect(result.family_name).toBeUndefined();
  });

  it("includes changed datetime fields", () => {
    const original = { pickup_window: "2025-02-15T14:30:00Z" };
    const form = { pickup_window: "2025-03-20T10:00:00Z" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.pickup_window).toBe("2025-03-20T10:00:00Z");
  });

  it("treats null → empty string datetime as unchanged", () => {
    const original = { pickup_window: null };
    const form = { pickup_window: "" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.pickup_window).toBeUndefined();
  });

  it("includes cleared datetime (value → empty string)", () => {
    const original = { pickup_window: "2025-02-15T14:30:00Z" };
    const form = { pickup_window: "" };
    const result = normalizeUpdatePayload(form, original);
    expect(result.pickup_window).toBe("");
  });

  it("omits an unchanged array compared by content (a fresh array is not a change)", () => {
    const original = { roles: [] as string[], extra_emails: ["a@example.com", "b@example.com"] };
    const form = { roles: [] as string[], extra_emails: ["a@example.com", "b@example.com"] };
    const result = normalizeUpdatePayload(form, original);
    expect(result).toEqual({});
  });

  it("includes a changed or reordered array", () => {
    const original = { roles: ["donor", "family"] };
    expect(normalizeUpdatePayload({ roles: ["donor", "referrer"] }, original).roles).toEqual(["donor", "referrer"]);
    expect(normalizeUpdatePayload({ roles: ["family", "donor"] }, original).roles).toEqual(["family", "donor"]);
  });

  it("includes an array when the original is not an array", () => {
    const result = normalizeUpdatePayload({ roles: ["donor"] }, { roles: null });
    expect(result.roles).toEqual(["donor"]);
  });
});

describe("toDatetimeLocalValue / fromDatetimeLocalValue", () => {
  it("round-trips an ISO datetime through datetime-local format", () => {
    const iso = "2025-02-15T14:30:00Z";
    const local = toDatetimeLocalValue(iso);
    const back = fromDatetimeLocalValue(local);
    // Both represent the same instant
    expect(new Date(iso).getTime()).toBe(new Date(back).getTime());
  });

  it("round-trips an ISO datetime with timezone offset", () => {
    const iso = "2025-02-15T14:30:00+05:00";
    const local = toDatetimeLocalValue(iso);
    const back = fromDatetimeLocalValue(local);
    expect(new Date(iso).getTime()).toBe(new Date(back).getTime());
  });

  it("returns empty string for null/undefined input", () => {
    expect(toDatetimeLocalValue(null)).toBe("");
    expect(toDatetimeLocalValue(undefined)).toBe("");
    expect(fromDatetimeLocalValue("")).toBe("");
  });

  it("returns empty string for invalid date", () => {
    expect(toDatetimeLocalValue("not-a-date")).toBe("");
    expect(fromDatetimeLocalValue("not-a-date")).toBe("");
  });

  it("fromDatetimeLocalValue produces no-milliseconds output", () => {
    const result = fromDatetimeLocalValue("2025-03-20T10:00");
    expect(result).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(result).not.toContain(".");
  });
});

describe("nowDate", () => {
  it("returns today as a date-only ISO string at fixed UTC-8", () => {
    vi.useFakeTimers();
    try {
      // Noon UTC → same Pacific day
      vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
      expect(nowDate()).toBe("2026-03-01");
      // Just before 08:00Z the Pacific day is still the prior one
      vi.setSystemTime(new Date("2026-03-01T07:59:59Z"));
      expect(nowDate()).toBe("2026-02-28");
      vi.setSystemTime(new Date("2026-03-01T08:00:00Z"));
      expect(nowDate()).toBe("2026-03-01");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("formatApiError", () => {
  it("returns detail string from response.data.detail", () => {
    const error = { response: { data: { detail: "Validation failed" } } };
    expect(formatApiError(error)).toBe("Validation failed");
  });

  it("returns msg string from response.data.msg", () => {
    const error = { response: { data: { msg: "Something went wrong" } } };
    expect(formatApiError(error)).toBe("Something went wrong");
  });

  it("prefers detail over msg when both present", () => {
    const error = { response: { data: { detail: "Detail msg", msg: "Msg msg" } } };
    expect(formatApiError(error)).toBe("Detail msg");
  });

  it("joins detail array with semicolons", () => {
    const error = { response: { data: { detail: ["Admin users must not have referrer_id", "Admin users must not have family_id"] } } };
    expect(formatApiError(error)).toBe("Admin users must not have referrer_id; Admin users must not have family_id");
  });

  it("handles single-element detail array", () => {
    const error = { response: { data: { detail: ["Referrer not found"] } } };
    expect(formatApiError(error)).toBe("Referrer not found");
  });

  it("returns JSON.stringify fallback when data is an object without detail/msg", () => {
    const error = { response: { data: { code: 500, info: "internal" } } };
    expect(formatApiError(error)).toBe('{"code":500,"info":"internal"}');
  });

  it("returns error.message for non-axios errors", () => {
    const error = new Error("Network failure");
    expect(formatApiError(error)).toBe("Network failure");
  });

  it("returns fallback for null error", () => {
    expect(formatApiError(null)).toBe("An error occurred");
  });

  it("returns custom fallback for null error", () => {
    expect(formatApiError(null, "Custom fallback")).toBe("Custom fallback");
  });

  it("returns fallback for error with no response and no message", () => {
    const error = {};
    expect(formatApiError(error)).toBe("An error occurred");
  });

  it("extracts msg from Pydantic validation error objects in detail array", () => {
    const error = {
      response: {
        data: {
          detail: [{ loc: ["body", "phone_number"], msg: "phone_number must contain 10 digits", type: "value_error" }],
        },
      },
    };
    expect(formatApiError(error)).toBe("phone_number must contain 10 digits");
  });

  it("extracts msg from multiple Pydantic validation error objects", () => {
    const error = {
      response: {
        data: {
          detail: [
            { loc: ["body", "name"], msg: "HTML tags are not allowed", type: "value_error" },
            { loc: ["body", "email"], msg: "Invalid email address: bad", type: "value_error" },
          ],
        },
      },
    };
    expect(formatApiError(error)).toBe("HTML tags are not allowed; Invalid email address: bad");
  });

  it("handles mixed string and object entries in detail array", () => {
    const error = {
      response: {
        data: {
          detail: ["Plain error string", { loc: ["body", "field"], msg: "Object error", type: "value_error" }],
        },
      },
    };
    expect(formatApiError(error)).toBe("Plain error string; Object error");
  });
});

describe("safe storage access", () => {
  const deny = () => {
    throw new Error("SecurityError: storage access denied");
  };

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("safeGetItem returns the stored value, or null when absent", () => {
    expect(safeGetItem("kim:test")).toBeNull();
    localStorage.setItem("kim:test", "hello");
    expect(safeGetItem("kim:test")).toBe("hello");
  });

  it("safeGetItem swallows failures and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window.localStorage, "getItem").mockImplementation(deny);
    expect(safeGetItem("kim:test")).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("safeSetItem persists the value", () => {
    safeSetItem("kim:test", "hello");
    expect(localStorage.getItem("kim:test")).toBe("hello");
  });

  it("safeSetItem swallows failures and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window.localStorage, "setItem").mockImplementation(deny);
    expect(() => safeSetItem("kim:test", "hello")).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it("safeRemoveItem removes the stored value", () => {
    localStorage.setItem("kim:test", "hello");
    safeRemoveItem("kim:test");
    expect(localStorage.getItem("kim:test")).toBeNull();
  });

  it("honors an explicit storage (sessionStorage)", () => {
    sessionStorage.clear();
    try {
      safeSetItem("kim:test", "hello", sessionStorage);
      expect(sessionStorage.getItem("kim:test")).toBe("hello");
      expect(localStorage.getItem("kim:test")).toBeNull();
      expect(safeGetItem("kim:test", sessionStorage)).toBe("hello");
      safeRemoveItem("kim:test", sessionStorage);
      expect(sessionStorage.getItem("kim:test")).toBeNull();
    } finally {
      sessionStorage.clear();
    }
  });

  it("safeRemoveItem swallows failures and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window.localStorage, "removeItem").mockImplementation(deny);
    expect(() => safeRemoveItem("kim:test")).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });
});

describe("pending claim family id", () => {
  const HOUR_MS = 60 * 60 * 1000;

  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips a family id", () => {
    setPendingClaimFamilyId(42);
    expect(getPendingClaimFamilyId()).toBe(42);
  });

  it("returns null when nothing is stored", () => {
    expect(getPendingClaimFamilyId()).toBeNull();
  });

  it("accepts entries set within the TTL", () => {
    localStorage.setItem("kim:pending-claim-family-id", JSON.stringify({ id: 9, setAt: Date.now() - HOUR_MS }));
    expect(getPendingClaimFamilyId()).toBe(9);
  });

  it("returns null for entries older than the TTL and clears them", () => {
    localStorage.setItem("kim:pending-claim-family-id", JSON.stringify({ id: 9, setAt: Date.now() - 3 * HOUR_MS }));
    expect(getPendingClaimFamilyId()).toBeNull();
    expect(localStorage.getItem("kim:pending-claim-family-id")).toBeNull();
  });

  it("returns null for malformed values and clears them", () => {
    for (const bad of ["abc", "0", "-3", "1.5", ""] as const) {
      localStorage.setItem("kim:pending-claim-family-id", bad);
      expect(getPendingClaimFamilyId()).toBeNull();
      expect(localStorage.getItem("kim:pending-claim-family-id")).toBeNull();
    }
  });

  it("clear removes the stored id", () => {
    setPendingClaimFamilyId(7);
    clearPendingClaimFamilyId();
    expect(getPendingClaimFamilyId()).toBeNull();
  });
});

describe("getApprovalStatusRowClass", () => {
  it("returns the green tint for fully approved families", () => {
    expect(getApprovalStatusRowClass({ deleted_at: null, wish_approval_status: "fully_approved" })).toBe("bg-emerald-50");
  });

  it("returns the amber tint for families waiting on admin", () => {
    expect(getApprovalStatusRowClass({ deleted_at: null, wish_approval_status: "waiting_admin" })).toBe("bg-amber-50");
  });

  it("returns no class for entering-wishes or waiting-referrer families", () => {
    expect(getApprovalStatusRowClass({ deleted_at: null, wish_approval_status: "entering_wishes" })).toBe("");
    expect(getApprovalStatusRowClass({ deleted_at: null, wish_approval_status: "waiting_referrer" })).toBe("");
  });

  it("returns no class for soft-deleted families regardless of status", () => {
    expect(getApprovalStatusRowClass({ deleted_at: "2025-02-02T00:00:00Z", wish_approval_status: "fully_approved" })).toBe("");
    expect(getApprovalStatusRowClass({ deleted_at: "2025-02-02T00:00:00Z", wish_approval_status: "waiting_admin" })).toBe("");
  });
});

describe("isFamilyLocked", () => {
  it("returns false for null/undefined input", () => {
    expect(isFamilyLocked(null)).toBe(false);
    expect(isFamilyLocked(undefined)).toBe(false);
  });

  it("returns false for entering_wishes", () => {
    expect(isFamilyLocked({ wish_approval_status: "entering_wishes" })).toBe(false);
  });

  it("returns true for waiting_referrer", () => {
    expect(isFamilyLocked({ wish_approval_status: "waiting_referrer" })).toBe(true);
  });

  it("returns true for waiting_admin", () => {
    expect(isFamilyLocked({ wish_approval_status: "waiting_admin" })).toBe(true);
  });

  it("returns true for fully_approved", () => {
    expect(isFamilyLocked({ wish_approval_status: "fully_approved" })).toBe(true);
  });
});

describe("isFamilyAdminApproved", () => {
  it("returns false for null/undefined input", () => {
    expect(isFamilyAdminApproved(null)).toBe(false);
    expect(isFamilyAdminApproved(undefined)).toBe(false);
  });

  it("returns true only for fully_approved", () => {
    expect(isFamilyAdminApproved({ wish_approval_status: "fully_approved" })).toBe(true);
    expect(isFamilyAdminApproved({ wish_approval_status: "waiting_admin" })).toBe(false);
    expect(isFamilyAdminApproved({ wish_approval_status: "waiting_referrer" })).toBe(false);
    expect(isFamilyAdminApproved({ wish_approval_status: "entering_wishes" })).toBe(false);
  });
});

describe("isExpiredInvite", () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const future = new Date(Date.now() + 60_000).toISOString();

  it("is true for an unredeemed code whose window has lapsed", () => {
    expect(isExpiredInvite({ redeemed: false, expires_at: past })).toBe(true);
  });

  it("is false for an unredeemed code still inside its window", () => {
    expect(isExpiredInvite({ redeemed: false, expires_at: future })).toBe(false);
  });

  it("is false for a redeemed code even once its window has lapsed — the code is spent", () => {
    expect(isExpiredInvite({ redeemed: true, expires_at: past })).toBe(false);
  });

  it("is false for a redeemed code still inside its window", () => {
    expect(isExpiredInvite({ redeemed: true, expires_at: future })).toBe(false);
  });
});

describe("getWishSubmitAction", () => {
  it("returns null for null/undefined input", () => {
    expect(getWishSubmitAction(null)).toBeNull();
    expect(getWishSubmitAction(undefined)).toBeNull();
  });

  it("returns submit for entering_wishes with no rejection reason", () => {
    expect(getWishSubmitAction({ wish_approval_status: "entering_wishes", wish_rejection_reason: null })).toBe("submit");
  });

  it("returns submit for entering_wishes even with a stale rejection reason", () => {
    expect(getWishSubmitAction({ wish_approval_status: "entering_wishes", wish_rejection_reason: "Needs more detail" })).toBe("submit");
  });

  it("returns submit while waiting_referrer (the family already requested review)", () => {
    expect(getWishSubmitAction({ wish_approval_status: "waiting_referrer", wish_rejection_reason: null })).toBe("submit");
  });

  it("returns resubmit at waiting_admin with a rejection reason", () => {
    expect(getWishSubmitAction({ wish_approval_status: "waiting_admin", wish_rejection_reason: "Admin rejected" })).toBe("resubmit");
  });

  it("returns null at waiting_admin awaiting admin review (no rejection reason)", () => {
    expect(getWishSubmitAction({ wish_approval_status: "waiting_admin", wish_rejection_reason: null })).toBeNull();
  });

  it("returns null for fully_approved regardless of rejection reason", () => {
    expect(getWishSubmitAction({ wish_approval_status: "fully_approved", wish_rejection_reason: null })).toBeNull();
    expect(getWishSubmitAction({ wish_approval_status: "fully_approved", wish_rejection_reason: "stale" })).toBeNull();
  });
});

describe("chooseSlipColumns", () => {
  it("uses the max columns for narrow cards", () => {
    expect(chooseSlipColumns(100)).toBe(3);
  });

  it("drops to two columns once three no longer fit (233 fits, 234 doesn't)", () => {
    expect(chooseSlipColumns(233)).toBe(3);
    expect(chooseSlipColumns(234)).toBe(2);
  });

  it("drops to one column once two no longer fit (358 fits, 359 doesn't)", () => {
    expect(chooseSlipColumns(358)).toBe(2);
    expect(chooseSlipColumns(359)).toBe(1);
  });

  it("keeps one column for cards wider than the page", () => {
    expect(chooseSlipColumns(1000)).toBe(1);
  });

  it("defaults to the max columns when the width is unknown", () => {
    expect(chooseSlipColumns(0)).toBe(3);
    expect(chooseSlipColumns(-5)).toBe(3);
  });

  it("respects custom page width, gap, and max columns", () => {
    expect(chooseSlipColumns(100, 1000, 10, 4)).toBe(4);
    expect(chooseSlipColumns(300, 1000, 10, 4)).toBe(3);
    expect(chooseSlipColumns(300, 700, 10, 2)).toBe(2);
  });
});
