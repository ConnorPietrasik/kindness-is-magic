import { describe, expect, it } from "vitest";
import type { FamilyThanksItem, ThankYouDonor } from "../types";
import { buildFamilyForwardDraft, buildThankYouDraft } from "./thankYouDraft";

const BASE: ThankYouDonor = {
  email: "donor@test.com",
  display_name: null,
  source: "claims",
  claim_count: 0,
  claim_family_names: [],
  latest_fulfilled_at: null,
  general_payment_count: 0,
  general_total_cents: 0,
  latest_donation_at: null,
  latest_activity_at: null,
  thanked_at: null,
  thanked_by_name: null,
};

const FAMILY: FamilyThanksItem = {
  id: 10,
  display_id: "3-2",
  family_name: "The Adams",
  photos: [],
  note: null,
  latest_material_at: null,
  sponsor: null,
  forwarded_at: null,
  pending: true,
};

describe("buildThankYouDraft", () => {
  it("greets by first name and confirms a single sponsorship without naming the family", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      display_name: "Ada Lovelace",
      source: "claims",
      claim_count: 1,
      claim_family_names: ["The Adams"],
    });
    expect(draft.subject).toBe("Thank you, Ada, for your sponsorship");
    expect(draft.message).toContain("Hi Ada,");
    expect(draft.message).toContain("your sponsorship");
    expect(draft.message).toContain("The family has received all their gifts");
    // Family names are PII and must never reach the donor
    expect(draft.message).not.toContain("The Adams");
  });

  it("falls back to a neutral greeting without a name", () => {
    const draft = buildThankYouDraft({ ...BASE, source: "claims", claim_count: 1 });
    expect(draft.subject).toBe("Thank you for your sponsorship");
    expect(draft.message).toContain("Hi there,");
  });

  it("uses the plural for multiple sponsorships without naming the families", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 2,
      claim_family_names: ["The Adams", "The Bells"],
    });
    expect(draft.message).toContain("your sponsorships");
    expect(draft.message).toContain("The families have all received their gifts");
    expect(draft.message).not.toContain("The Adams");
    expect(draft.message).not.toContain("The Bells");
  });

  it("general donors get the total, not family names", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      display_name: "Gil Giver",
      source: "general",
      general_payment_count: 1,
      general_total_cents: 50_000,
    });
    expect(draft.subject).toBe("Thank you, Gil, for your donation");
    expect(draft.message).toContain("$500 donation to Kindness Is Magic");
    expect(draft.message).not.toContain("family");
  });

  it("aggregates multiple general donations", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "general",
      general_payment_count: 2,
      general_total_cents: 12_500,
    });
    expect(draft.message).toContain("donations to Kindness Is Magic ($125 in total)");
  });

  it("keeps cents on non-whole amounts", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "general",
      general_payment_count: 1,
      general_total_cents: 9_950,
    });
    expect(draft.message).toContain("$99.50");
  });

  it("combines both sides for a 'both' donor", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      display_name: "Beth Both",
      source: "both",
      claim_count: 1,
      claim_family_names: ["The Beths"],
      general_payment_count: 1,
      general_total_cents: 40_000,
    });
    expect(draft.subject).toBe("Thank you, Beth, for your generosity");
    expect(draft.message).toContain("your sponsorship");
    expect(draft.message).toContain("$400 donation to Kindness Is Magic");
    expect(draft.message).not.toContain("The Beths");
  });

  it("ends with the program sign-off", () => {
    const draft = buildThankYouDraft({ ...BASE, source: "general", general_payment_count: 1, general_total_cents: 10_000 });
    expect(draft.message).toContain("The Kindness Is Magic team");
  });

  it("carries no family material — the forward is a separate email", () => {
    const draft = buildThankYouDraft({ ...BASE, source: "claims", claim_count: 1 });
    expect(draft.message).not.toContain("{{image:");
    expect(draft.message).not.toContain("From Family");
  });
});

describe("buildFamilyForwardDraft", () => {
  it("returns null when the family has nothing to forward", () => {
    expect(buildFamilyForwardDraft(FAMILY)).toBeNull();
    expect(buildFamilyForwardDraft({ ...FAMILY, note: "   " })).toBeNull();
  });

  it("forwards a note on its own", () => {
    const draft = buildFamilyForwardDraft({ ...FAMILY, note: "The kids loved the coats!" });
    expect(draft?.subject).toBe("Thank you from Family #3-2");
    expect(draft?.message).toContain("The kids loved the coats!");
    expect(draft?.message).not.toContain("{{image:");
  });

  it("forwards photos with no note", () => {
    const draft = buildFamilyForwardDraft({
      ...FAMILY,
      photos: [{ id: 1, url_token: "tok_a", created_at: "2026-12-01T12:00:00Z" }],
    });
    expect(draft?.message).toContain("{{image:tok_a}}");
  });

  it("puts the note before the pictures", () => {
    const draft = buildFamilyForwardDraft({
      ...FAMILY,
      note: "The kids loved the coats!",
      photos: [{ id: 1, url_token: "tok_a", created_at: "2026-12-01T12:00:00Z" }],
    });
    expect(draft?.message.indexOf("The kids loved the coats!") ?? -1).toBeLessThan(draft?.message.indexOf("{{image:tok_a}}") ?? -1);
  });

  it("keeps every picture, in order", () => {
    const draft = buildFamilyForwardDraft({
      ...FAMILY,
      photos: [
        { id: 1, url_token: "tok_a", created_at: "2026-12-01T12:00:00Z" },
        { id: 2, url_token: "tok_b", created_at: "2026-12-02T12:00:00Z" },
      ],
    });
    expect(draft?.message.indexOf("{{image:tok_a}}")).toBeLessThan(draft?.message.indexOf("{{image:tok_b}}") ?? -1);
  });

  it("greets the sponsor by first name", () => {
    const draft = buildFamilyForwardDraft({
      ...FAMILY,
      note: "Thanks!",
      sponsor: { email: "sponsor@test.com", display_name: "Ada Lovelace" },
    });
    expect(draft?.message).toContain("Hi Ada,");
  });

  it("falls back to a neutral greeting with no sponsor", () => {
    const draft = buildFamilyForwardDraft({ ...FAMILY, note: "Thanks!" });
    expect(draft?.message).toContain("Hi,");
    expect(draft?.message).not.toContain("Hi there,");
  });

  it("names the family by display ID, never by name", () => {
    const draft = buildFamilyForwardDraft({ ...FAMILY, note: "Thanks!" });
    expect(draft?.message).toContain("Family #3-2");
    expect(draft?.message).not.toContain("The Adams");
  });

  it("falls back when the family is not enumerated", () => {
    const draft = buildFamilyForwardDraft({ ...FAMILY, display_id: "0", note: "Thanks!" });
    expect(draft?.subject).toBe("A thank-you from a family");
    expect(draft?.message).toContain("a family");
    expect(draft?.message).not.toContain("Family #0");
  });

  it("signs off from the org", () => {
    const draft = buildFamilyForwardDraft({ ...FAMILY, note: "Thanks!" });
    expect(draft?.message).toContain("The Kindness Is Magic team");
  });
});
