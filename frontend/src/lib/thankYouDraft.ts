/** The two thank-you drafts: the org's own message to a donor, and the
 *  separate forward of one family's thank-you to its sponsor.
 *
 *  They are separate emails on purpose — the org thanks its donors first, and
 *  a family's note and photos go out later, per family, only if the family
 *  chose to share them.
 */

import type { FamilyThanksItem, ThankYouDonor } from "../types";
import { imageMarker } from "./emailPreview";
import { formatUsd } from "./utils";

export interface ThankYouDraft {
  subject: string;
  message: string;
}

/** The first token of a display/buyer name — null when there is no name. */
function firstNameOf(name: string | null): string | null {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function claimParagraph(donor: ThankYouDonor): string {
  if (donor.claim_count === 1) {
    return `Thank you so much for your sponsorship! The family has received all their gifts, and we are so grateful for your kindness.`;
  }
  return `Thank you so much for your sponsorships! The families have all received their gifts, and we are so grateful for your kindness.`;
}

function generalParagraph(donor: ThankYouDonor): string {
  const total = formatUsd(donor.general_total_cents);
  if (donor.general_payment_count === 1) {
    return `Thank you for your ${total} donation to Kindness Is Magic; 100% of it went straight to gifts for families.`;
  }
  return `Thank you for your donations to Kindness Is Magic (${total} in total); 100% of them went straight to gifts for families.`;
}

/** The org's thank-you to a donor — their gift, and nothing about any family. */
export function buildThankYouDraft(donor: ThankYouDonor): ThankYouDraft {
  const first = firstNameOf(donor.display_name);
  // Closing comma completes the vocative ("Thank you, Ada, for…").
  const name = first ? `, ${first},` : "";

  const subjectBySource: Record<ThankYouDonor["source"], string> = {
    claims: `Thank you${name} for your sponsorship`,
    general: `Thank you${name} for your donation`,
    both: `Thank you${name} for your generosity`,
  };

  const paragraphs: string[] = [];
  if (donor.claim_count > 0) paragraphs.push(claimParagraph(donor));
  if (donor.general_payment_count > 0) paragraphs.push(generalParagraph(donor));
  paragraphs.push(
    "Your generosity is what makes this program possible. Thank you for being part of something wonderful.\n\nWith gratitude,\nThe Kindness Is Magic team"
  );

  return { subject: subjectBySource[donor.source], message: `Hi ${first ?? "there"},\n\n${paragraphs.join("\n\n")}` };
}

/** The forward of one family's thank-you to its sponsor.
 *
 *  The family is named by its public display ID — the same ID the family saw
 *  on its wish cards — never by name, which stays on the admin side.
 *
 *  Returns null when the family has nothing to forward, so the caller can hide
 *  the action rather than open an empty composer.
 */
export function buildFamilyForwardDraft(family: FamilyThanksItem): ThankYouDraft | null {
  const note = family.note?.trim();
  if (!note && family.photos.length === 0) return null;

  const first = firstNameOf(family.sponsor?.display_name ?? null);
  const greeting = first ? `Hi ${first},` : "Hi,";
  const label = family.display_id && family.display_id !== "0" ? `Family #${family.display_id}` : "a family";

  const paragraphs: string[] = [`Thank you for your kindness — ${label} wanted to pass along a message for you.`];
  if (note) paragraphs.push(note);
  // Each picture on its own line; the renderer swaps the marker for the image.
  paragraphs.push(...family.photos.map((photo) => imageMarker(photo.url_token)));

  paragraphs.push("With gratitude,\nThe Kindness Is Magic team");

  return {
    subject: family.display_id && family.display_id !== "0" ? `Thank you from ${label}` : "A thank-you from a family",
    message: `${greeting}\n\n${paragraphs.join("\n\n")}`,
  };
}
