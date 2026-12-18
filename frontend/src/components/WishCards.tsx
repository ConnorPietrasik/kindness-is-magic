/** WishCards — shared printable wish-card sheet. */

import type { ReactNode } from "react";
import type { DonorWishSummary, PersonRole, WishCardFamily, WishType } from "../types";
import { personRoleLabel, wishTypeLabel } from "../types";
import { Logo } from "./Logo";
import { wishText } from "./WishCell";

/* ------------------------------------------------------------------ */
/* Card model                                                          */
/* ------------------------------------------------------------------ */

export interface WishCard {
  key: string;
  kind: "person" | "family";
  /** Owner's flat ID + type suffix (e.g. 3-2-1A; family wish: 3-2-F). */
  display_id: string;
  /** "Son Alice" — person cards only. */
  name: string | null;
  given_name: string | null;
  /** Person cards only. The app stores no gender, so the pre-printed overlay prints this role's
   * label ("Son", "Cat") in the card's Gender slot. */
  role: PersonRole | null;
  age: number | null;
  /** Null for adult wishes (the age line stands on its own) and family cards. */
  wish_type: string | null;
  description: string;
  size: string | null;
  color: string | null;
  /** Null on the public sheet; rendered only with the "include purchase info" option. */
  purchased_where: string | null;
  purchaser_note: string | null;
  /** Null on the public sheet; feeds the sheet's print actions, never printed on the card. */
  printed_at: string | null;
}

/* ------------------------------------------------------------------ */
/* Person-card mapping (shared by the public and purchaser sheets)    */
/* ------------------------------------------------------------------ */

/** A person-shaped owner for the person cards — matches both the public
    list's `PersonWishItem` and the assigned-gift sheets' `WishCardPerson`. */
export interface WishCardPersonOwner {
  display_id: string;
  given_name: string;
  role: PersonRole;
  age: number;
  wishes: DonorWishSummary[];
}

/** A wish feeding a card — the public sheet's plain content summary or the
    purchaser/admin sheets' `WishCardWish` (which adds the optional
    purchase-tracking and printed-at fields). */
export type CardWishSource = DonorWishSummary & {
  purchased_where?: string | null;
  purchaser_note?: string | null;
  printed_at?: string | null;
};

/** Wish types that appear on person cards, in card order (adults have only "adult"). */
const PERSON_WISH_ORDER: WishType[] = ["practical", "fun", "adult"];

/** A person's wishes in card order (practical → fun → adult), dropping wish
    types that don't appear on person cards. */
export function orderWishesForCards(wishes: DonorWishSummary[]): DonorWishSummary[] {
  return [...wishes]
    .filter((w) => PERSON_WISH_ORDER.includes(w.type))
    .sort((a, b) => PERSON_WISH_ORDER.indexOf(a.type) - PERSON_WISH_ORDER.indexOf(b.type));
}

/** One card for one of a person's wishes. */
export function personCard(owner: WishCardPersonOwner, wish: CardWishSource): WishCard {
  return {
    key: String(wish.id),
    kind: "person",
    display_id: wish.display_id ?? owner.display_id,
    name: `${personRoleLabel(owner.role)} ${owner.given_name}`,
    given_name: owner.given_name,
    role: owner.role,
    age: owner.age,
    wish_type: wish.type === "adult" ? null : wishTypeLabel(wish.type),
    description: wish.description,
    size: wish.size,
    color: wish.color,
    purchased_where: wish.purchased_where ?? null,
    purchaser_note: wish.purchaser_note ?? null,
    printed_at: wish.printed_at ?? null,
  };
}

/**
 * Flatten a family-grouped wish-card response into the printable card set:
 * family blocks in list order, each leading with its family-wish card, then
 * people in id order. The sheet does not re-sort a person's wishes.
 */
export function buildWishCardsFromGroups(groups: WishCardFamily[]): WishCard[] {
  const cards: WishCard[] = [];
  for (const fam of groups) {
    const familyWish = fam.family_wish;
    if (familyWish) {
      cards.push({
        key: String(familyWish.id),
        kind: "family",
        display_id: familyWish.display_id ?? fam.display_id,
        name: null,
        given_name: null,
        role: null,
        age: null,
        wish_type: null,
        description: familyWish.description,
        size: familyWish.size,
        color: familyWish.color,
        purchased_where: familyWish.purchased_where,
        purchaser_note: familyWish.purchaser_note,
        printed_at: familyWish.printed_at,
      });
    }
    for (const person of fam.people) {
      for (const wish of person.wishes) {
        cards.push(personCard(person, wish));
      }
    }
  }
  return cards;
}

/* ------------------------------------------------------------------ */
/* Print layout                                                        */
/* ------------------------------------------------------------------ */

/** The three grid densities `WishCardSheet` renders. */
export type WishCardGridLayout = "standard" | "compact" | "dense";

/** "preprinted" is only selectable where the options list includes it and the overlay is rendered. */
export type WishCardLayout = WishCardGridLayout | "preprinted";

export const WISH_CARD_GRID_LAYOUT_OPTIONS: { value: WishCardGridLayout; label: string }[] = [
  { value: "standard", label: "Standard — 4 per page" },
  { value: "compact", label: "Compact — 9 per page" },
  { value: "dense", label: "Dense — 12 per page" },
];

export const WISH_CARD_SHEET_LAYOUT_OPTIONS: { value: WishCardLayout; label: string }[] = [
  ...WISH_CARD_GRID_LAYOUT_OPTIONS,
  { value: "preprinted", label: "Pre-printed cards — 4 per page" },
];

/** Print-layout picker for the sheet toolbars — `options` decides which layouts the page offers. */
export function WishCardLayoutSelect<L extends WishCardLayout>({
  value,
  onChange,
  options,
}: {
  value: L;
  onChange: (layout: L) => void;
  options: readonly { value: L; label: string }[];
}) {
  return (
    <select
      aria-label="Print layout"
      value={value}
      onChange={(e) => onChange(e.target.value as L)}
      className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 transition-colors focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export interface WishCardSheetProps {
  children: ReactNode;
  layout?: WishCardGridLayout;
}

/**
 * The wish-card grid plus its print styles. In the dense layouts the card
 * box stays in plain inches and the content is zoomed instead, so the screen
 * preview matches the print.
 */
export function WishCardSheet({ children, layout = "standard" }: WishCardSheetProps) {
  return (
    <>
      <div className={layout === "standard" ? "wish-cards-grid" : `wish-cards-grid wish-cards-grid--${layout}`}>{children}</div>
      <style>{`
        /* @page margin 0 — any margin makes the browser draw print
           header/footer in it; visual margins come from the cards instead. */
        @page { size: letter; margin: 0; }
        .wish-cards-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 3.7in));
          gap: 0.2in;
          justify-content: center;
        }
        .wish-card {
          min-height: 4.9in;
          /* Keep each card whole across page breaks */
          break-inside: avoid;
          page-break-inside: avoid;
          overflow-wrap: break-word;
        }
        /* Compact layout — 3×3 (9 cards per US Letter page). Page fit
           (print): 3 rows × (3.1in card + 2×0.25in margins) = 10.8in <
           11in; width: 3 × 2.6in + 2 × 0.15in gaps = 8.1in → 0.2in side
           margins. The card box stays 3.1in tall in plain inches — the
           content wrapper is zoomed instead. */
        .wish-cards-grid--compact {
          grid-template-columns: repeat(3, minmax(0, 2.6in));
          gap: 0.15in;
        }
        .wish-cards-grid--compact .wish-card { min-height: 3.1in; }
        .wish-cards-grid--compact .wish-card-inner { zoom: 0.6; }
        /* Dense layout — 3×4 (12 cards per US Letter page). Page fit
           (print): 4 rows × (2.5in card + 2×0.1in margins) = 10.8in <
           11in; the width is the compact grid's (3 × 2.6in + 2 × 0.15in
           gaps = 8.1in → 0.2in side margins). The card's top/bottom
           padding drops from 20px to 12px and the content wrapper zooms
           0.55. */
        .wish-cards-grid--dense {
          grid-template-columns: repeat(3, minmax(0, 2.6in));
          /* row-gap 0.2in matches the print row gap (2×0.1in card
             margins) so the screen preview mirrors the sheet */
          gap: 0.2in 0.15in;
        }
        .wish-cards-grid--dense .wish-card {
          min-height: 2.5in;
          padding-top: 12px;
          padding-bottom: 12px;
        }
        .wish-cards-grid--dense .wish-card-inner { zoom: 0.55; }
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; }
          main { max-width: none !important; padding: 0 !important; }
          /* Per-page visual margins: block padding/margin would only apply at
             the sheet's start/end, not on each page. */
          .wish-cards-grid { row-gap: 0; }
          /* B&W print — the family card keeps a heavier border. */
          .wish-card {
            margin: 0.25in 0;
            background: white !important;
            color: black !important;
            border-color: black !important;
            box-shadow: none !important;
          }
          .wish-card--family { border-width: 3px !important; }
          /* Dense uses tighter top/bottom print margins (0.1in) to fit
             the 4th row — 0.25in would not. */
          .wish-cards-grid--dense .wish-card { margin: 0.1in 0; }
        }
      `}</style>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

export function WishCardView({
  card,
  showPurchase = false,
  hideWishes = false,
}: {
  card: WishCard;
  showPurchase?: boolean;
  /** Print the card's identifying header only — the gift stays a surprise. */
  hideWishes?: boolean;
}) {
  if (card.kind === "family") {
    return (
      <article className="wish-card wish-card--family flex flex-col rounded-xl border-2 border-green-700 bg-green-50 p-5">
        <div className="wish-card-inner flex flex-1 flex-col">
          {/* ID + logo oversized for distance readability — ID block ≈ 2/3 of
              the card width, logo the remaining 1/3 */}
          <div className="flex items-center">
            <div className="flex w-1/3 justify-center">
              <Logo className="h-24 w-24" variant="print" />
            </div>
            <span className="w-2/3 text-right font-mono text-4xl font-black leading-none text-green-900">#{card.display_id}</span>
          </div>
          <h2 className="mt-4 text-2xl font-bold text-green-900">Family Wish</h2>
          {hideWishes ? (
            /* Spacer in place of the wish body — the card keeps its shape and
               any purchase lines still sit at the foot */
            <div className="flex-1" />
          ) : (
            <p className="mt-3 flex-1 text-xl font-semibold leading-snug text-gray-900">{card.description}</p>
          )}
          <div className="text-lg font-semibold text-green-900">
            {hideWishes ? null : <SizeColorLines card={card} />}
            {showPurchase ? <PurchaseLines card={card} /> : null}
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="wish-card flex flex-col rounded-xl border border-slate-300 bg-white p-5">
      <div className="wish-card-inner flex flex-1 flex-col">
        {/* ID + logo oversized for distance readability — ID block ≈ 2/3 of
            the card width, logo the remaining 1/3 */}
        <div className="flex items-center">
          <div className="flex w-1/3 justify-center">
            <Logo className="h-24 w-24" variant="print" />
          </div>
          <span className="w-2/3 text-right font-mono text-4xl font-black leading-none text-gray-700">#{card.display_id}</span>
        </div>
        <h2 className="mt-4 text-2xl font-bold text-gray-900">{card.name}</h2>
        <p className="mt-1 text-sm font-medium text-gray-600">
          Age {card.age}
          {/* The type word is a spoiler — hidden with the wish, though the ID's
              trailing letter still names it */}
          {card.wish_type && !hideWishes ? ` · ${card.wish_type}` : ""}
        </p>
        {hideWishes ? (
          /* Spacer in place of the wish body — the card keeps its shape and
             any purchase lines still sit at the foot */
          <div className="flex-1" />
        ) : (
          <p className="mt-3 flex-1 text-xl font-semibold leading-snug text-gray-900">{card.description}</p>
        )}
        <div className="text-lg font-semibold text-gray-900">
          {hideWishes ? null : <SizeColorLines card={card} />}
          {showPurchase ? <PurchaseLines card={card} /> : null}
        </div>
      </div>
    </article>
  );
}

/** Size and color lines — each shown only when set. */
function SizeColorLines({ card }: { card: WishCard }) {
  if (!card.size && !card.color) return null;
  return (
    <>
      {card.size ? <p>Size: {card.size}</p> : null}
      {card.color ? <p>Color: {card.color}</p> : null}
    </>
  );
}

/** Always shown under the "include purchase info" option; bare lines so the
    shopper can write it in while shopping and enter it on the site later. */
function PurchaseLines({ card }: { card: WishCard }) {
  return (
    <>
      <p>{card.purchased_where ? `Purchased where: ${card.purchased_where}` : "Purchased where:"}</p>
      <p>{card.purchaser_note ? `Purchaser note: ${card.purchaser_note}` : "Purchaser note:"}</p>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Pre-printed card overlay                                            */
/* ------------------------------------------------------------------ */

/**
 * The pre-printed cards (printed by a shop from the owner's PDF) already
 * carry the logo, labels and chrome, so this layout prints only the values,
 * positioned to land next to the printed labels. Print at 100% scale, lay
 * the sheet over the pre-printed one, cut the four cards out together.
 *
 * Each slot sits at a different offset within its quadrant of the pre-printed
 * sheet, so every slot carries its own absolute position rather than sharing
 * one template; `PreprintedPositions` holds them (the sheet's fine-tune panel
 * edits them; defaults are the measured positions).
 */

/** Top-left of each slot's `Family#:` label, pt from the page's top-left. */
const PREPRINTED_SLOTS: readonly { left: number; top: number }[] = [
  { left: 39.2, top: 30.4 }, // top-left (the misaligned one — kept as printed)
  { left: 324.8, top: 30.4 }, // top-right
  { left: 24.4, top: 431 }, // bottom-left
  { left: 324.8, top: 431 }, // bottom-right
];

/** Screen labels for the fine-tune inputs, in slot order. */
export const PREPRINTED_SLOT_LABELS = ["Top-left card", "Top-right card", "Bottom-left card", "Bottom-right card"] as const;

/**
 * The sheet's "fine-tune" inputs edit these directly, so minor printer
 * alignment can be corrected without touching the code.
 */
export interface PreprintedPositions {
  /** One position per slot, in slot order. */
  slots: readonly { left: number; top: number }[];
  valueLeft: number;
}

/** Field rows: pt below the slot origin (Family#, ID#, Name, Gender, Age,
    Wish) and the width left for the (possibly wrapping) value. */
const PREPRINTED_VALUE_LEFT_PT = 72;
const PREPRINTED_VALUE_WIDTH = "180pt";
const PREPRINTED_ROWS = [
  { field: "family", top: 0 },
  { field: "id", top: 41 },
  { field: "name", top: 123 },
  { field: "gender", top: 164 },
  { field: "age", top: 205 },
  { field: "wish", top: 246 },
] as const;

/** Deep-frozen so a consumer can't poison the defaults the reset button reuses. */
export const DEFAULT_PREPRINTED_POSITIONS: PreprintedPositions = Object.freeze({
  slots: Object.freeze(PREPRINTED_SLOTS.map((s) => Object.freeze({ left: s.left, top: s.top }))),
  valueLeft: PREPRINTED_VALUE_LEFT_PT,
});

type PreprintedField = (typeof PREPRINTED_ROWS)[number]["field"];

/**
 * Split a wish display ID into the card's two ID slots: family ID (first two
 * segments, e.g. `3-2`) and scoped ID (the rest, e.g. `1A`). Short IDs fall
 * back to family `0` + the full ID.
 */
export function splitPreprintedIds(displayId: string): { familyId: string; scopedId: string } {
  const parts = displayId.split("-");
  if (parts.length < 3) return { familyId: "0", scopedId: displayId };
  return { familyId: parts.slice(0, 2).join("-"), scopedId: parts.slice(2).join("-") };
}

/** `perPage` clamped to ≥ 1 — a zero/negative size would never advance the loop. */
export function chunkCards<T>(items: T[], perPage: number): T[][] {
  const size = Math.max(1, perPage);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** The pre-printed field values for one card — blanks are dropped, so a
    family card simply has no Name/Gender/Age slots. *hideWishes* drops the
    wish slot entirely, leaving the shop's pre-printed "Wish:" line blank. */
function preprintedValues(card: WishCard, hideWishes: boolean): Record<PreprintedField, string> {
  const { familyId, scopedId } = splitPreprintedIds(card.display_id);
  return {
    family: familyId,
    id: scopedId,
    name: card.kind === "family" ? "FAMILY" : (card.given_name ?? ""),
    // The card's Gender slot prints the role's label ("Son", "Cat") — the
    // app stores no gender, and the role there is what the owner wants.
    gender: card.role != null ? personRoleLabel(card.role) : "",
    age: card.age != null ? String(card.age) : "",
    wish: hideWishes ? "" : wishText(card),
  };
}

function PreprintedOverlayCard({ card, hideWishes }: { card: WishCard; hideWishes: boolean }) {
  const values = preprintedValues(card, hideWishes);
  return (
    <>
      {PREPRINTED_ROWS.filter((row) => values[row.field] !== "").map((row) => (
        <span key={row.field} className="preprinted-value" style={{ top: `${row.top}pt` }}>
          {values[row.field]}
        </span>
      ))}
    </>
  );
}

export interface PreprintedWishCardSheetProps {
  /** Chunked into pages of four, top-left → bottom-right within each page. */
  cards: WishCard[];
  positions?: PreprintedPositions;
  hideWishes?: boolean;
}

/** The pre-printed overlay sheet: value blocks positioned at the measured slots. */
export function PreprintedWishCardSheet({
  cards,
  positions = DEFAULT_PREPRINTED_POSITIONS,
  hideWishes = false,
}: PreprintedWishCardSheetProps) {
  const pages = chunkCards(cards, PREPRINTED_SLOTS.length);
  return (
    <>
      <div className="preprinted-sheet">
        {pages.map((page, pageIndex) => (
          <div key={pageIndex} className="preprinted-page mx-auto mb-4 border border-gray-200 bg-white shadow-sm">
            {page.map((card, slotIndex) => {
              // The fallbacks are unreachable (sanitization guarantees one position
              // per slot) — they only satisfy the index types.
              const position = positions.slots[slotIndex] ?? PREPRINTED_SLOTS[slotIndex] ?? { left: 0, top: 0 };
              return (
                <div key={card.key} className="preprinted-slot" style={{ left: `${position.left}pt`, top: `${position.top}pt` }}>
                  <PreprintedOverlayCard card={card} hideWishes={hideWishes} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <style>{`
        @page { size: letter; margin: 0; }
        .preprinted-sheet { background: white; }
        .preprinted-page {
          position: relative;
          width: 8.5in;
          height: 11in;
          break-after: page;
          page-break-after: always;
        }
        .preprinted-page:last-child {
          break-after: auto;
          page-break-after: auto;
        }
        .preprinted-slot { position: absolute; }
        .preprinted-value {
          position: absolute;
          left: ${positions.valueLeft}pt;
          width: ${PREPRINTED_VALUE_WIDTH};
          font-family: Arial, Helvetica, sans-serif;
          font-size: 17pt;
          line-height: 1.2;
          color: black;
          overflow-wrap: break-word;
        }
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; }
          main { max-width: none !important; padding: 0 !important; }
          .preprinted-page { border: none !important; box-shadow: none !important; margin: 0 !important; }
        }
      `}</style>
    </>
  );
}
