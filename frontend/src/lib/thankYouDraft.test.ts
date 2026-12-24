import { describe, expect, it } from "vitest";
import type { ThankYouDonor } from "../types";
import { buildThankYouDraft } from "./thankYouDraft";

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
  thank_you_photos: [],
  thank_you_notes: [],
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
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      claim_family_names: ["The Adams"],
    });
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
    const draft = buildThankYouDraft({
      ...BASE,
      source: "general",
      general_payment_count: 1,
      general_total_cents: 10_000,
    });
    expect(draft.message).toContain("The Kindness Is Magic team");
  });

  it("labels each family's section with its display ID", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 2,
      claim_family_names: ["The Adams", "The Bells"],
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "Adams note",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-01T12:00:00Z",
        },
        {
          id: 2,
          family_id: 20,
          url_token: "tok_b",
          note: "Bells note",
          family_name: "The Bells",
          display_id: "3-4",
          created_at: "2026-12-01T12:00:00Z",
        },
      ],
    });
    expect(draft.message.indexOf("From Family #3-2:")).toBeLessThan(draft.message.indexOf("Adams note"));
    expect(draft.message.indexOf("From Family #3-4:")).toBeLessThan(draft.message.indexOf("Bells note"));
    expect(draft.message.indexOf("From Family #3-2:")).toBeLessThan(draft.message.indexOf("From Family #3-4:"));
    expect(draft.message).not.toContain("The Adams");
    expect(draft.message).not.toContain("The Bells");
  });

  it("puts the org sign-off above the family sections", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "Hi!",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-01T12:00:00Z",
        },
      ],
    });
    expect(draft.message.indexOf("With gratitude,")).toBeLessThan(draft.message.indexOf("From Family #3-2:"));
  });

  it("includes a note from a family with no photos", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      thank_you_notes: [{ family_id: 10, family_name: "The Adams", note: "Just words, no photos", display_id: "3-2" }],
    });
    expect(draft.message).toContain("From Family #3-2:");
    expect(draft.message).toContain("Just words, no photos");
    expect(draft.message).not.toContain("The Adams");
  });

  it("does not duplicate a note when the family also has photos", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "Same note",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-01T12:00:00Z",
        },
      ],
      thank_you_notes: [{ family_id: 10, family_name: "The Adams", note: "Same note", display_id: "3-2" }],
    });
    expect(draft.message.split("Same note").length - 1).toBe(1);
  });

  it("falls back to the generic header when a family is not enumerated", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: null,
          family_name: "The Adams",
          display_id: "0",
          created_at: "2026-12-01T12:00:00Z",
        },
      ],
    });
    expect(draft.message).toContain("From the family:");
    expect(buildThankYouDraft({ ...BASE, source: "claims", claim_count: 1 }).message).not.toContain("From the family:");
  });

  it('keeps un-enumerated families in separate sections (both display_id "0")', () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 2,
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "Adams note",
          family_name: "The Adams",
          display_id: "0",
          created_at: "2026-12-01T12:00:00Z",
        },
        {
          id: 2,
          family_id: 20,
          url_token: "tok_b",
          note: "Bells note",
          family_name: "The Bells",
          display_id: "0",
          created_at: "2026-12-01T12:00:00Z",
        },
      ],
    });
    expect(draft.message.split("From the family:").length - 1).toBe(2);
    expect(draft.message.indexOf("Adams note")).toBeLessThan(draft.message.indexOf("Bells note"));
  });

  it("embeds family thank-you photos with their notes, never the family name", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      display_name: "Ada Lovelace",
      source: "claims",
      claim_count: 1,
      claim_family_names: ["The Adams"],
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "The kids loved the coats!",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-01T12:00:00Z",
        },
        {
          id: 2,
          family_id: 10,
          url_token: "tok_b",
          note: null,
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-02T12:00:00Z",
        },
      ],
    });
    expect(draft.message).toContain("The kids loved the coats!");
    expect(draft.message).toContain("{{image:tok_a}}");
    expect(draft.message).toContain("{{image:tok_b}}");
    expect(draft.message).not.toContain("The Adams");
  });

  it("collapses consecutive identical notes to one paragraph", () => {
    const draft = buildThankYouDraft({
      ...BASE,
      source: "claims",
      claim_count: 1,
      claim_family_names: ["The Adams"],
      thank_you_photos: [
        {
          id: 1,
          family_id: 10,
          url_token: "tok_a",
          note: "Same note",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-01T12:00:00Z",
        },
        {
          id: 2,
          family_id: 10,
          url_token: "tok_b",
          note: "Same note",
          family_name: "The Adams",
          display_id: "3-2",
          created_at: "2026-12-02T12:00:00Z",
        },
      ],
    });
    expect(draft.message.split("Same note").length - 1).toBe(1);
    expect(draft.message).toContain("{{image:tok_a}}");
    expect(draft.message).toContain("{{image:tok_b}}");
  });
});
