/** buildThankYouDraft — a personalized thank-you email draft for one donor row on the thank-you list. */

import type { ThankYouDonor, ThankYouNoteRef, ThankYouPhotoRef } from "../types";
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

/** The section header for one family's forwarded message. */
function familyHeader(displayId: string): string {
  return displayId && displayId !== "0" ? `From Family #${displayId}:` : "From the family:";
}

/**
 * The photo blocks for one donor, grouped by family: each family gets a
 * "From Family #<display_id>:" header (the public ID the donor used on
 * their wish cards — capitalized, since it names a specific family), then
 * its note (the family's own words) followed by each picture marker.
 * Consecutive photos sharing a note collapse to one paragraph. A family
 * outside the active enumeration (display_id "0") falls back to the
 * generic "From the family:" header.
 */
function thankYouPhotoBlocks(photos: ThankYouPhotoRef[]): string[] {
  const blocks: string[] = [];
  // Group by family identity, not display_id: un-enumerated families all
  // share "0" and must still get separate sections.
  let lastFamilyId: number | null = null;
  let lastNote: string | null = null;
  for (const photo of photos) {
    if (photo.family_id !== lastFamilyId) {
      blocks.push(familyHeader(photo.display_id));
      lastFamilyId = photo.family_id;
      lastNote = null;
    }
    const note = photo.note?.trim() || null;
    if (note && note !== lastNote) blocks.push(note);
    lastNote = note;
    blocks.push(imageMarker(photo.url_token));
  }
  return blocks;
}

/** Note-only families (no photos): header + the family's own words. */
function thankYouNoteBlocks(notes: ThankYouNoteRef[], photoFamilyIds: Set<number>): string[] {
  const blocks: string[] = [];
  for (const note of notes) {
    if (photoFamilyIds.has(note.family_id)) continue;
    const text = note.note.trim();
    if (!text) continue;
    blocks.push(familyHeader(note.display_id), text);
  }
  return blocks;
}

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
  // The org's sign-off comes before the family sections so the family's
  // note and photos read as a separate, forwarded message.
  paragraphs.push(
    "Your generosity is what makes this program possible. Thank you for being part of something wonderful.\n\nWith gratitude,\nThe Kindness Is Magic team"
  );
  paragraphs.push(...thankYouPhotoBlocks(donor.thank_you_photos));
  paragraphs.push(...thankYouNoteBlocks(donor.thank_you_notes ?? [], new Set(donor.thank_you_photos.map((photo) => photo.family_id))));

  return { subject: subjectBySource[donor.source], message: `Hi ${first ?? "there"},\n\n${paragraphs.join("\n\n")}` };
}
