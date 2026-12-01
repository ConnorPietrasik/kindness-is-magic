/**
 * WishCards — shared printable wish-card sheet.
 *
 * Used by the public per-family sheet (FamilyWishCards) and the purchaser's
 * sheet covering every assigned wish (PurchaserWishCards): the same card
 * layout and print styles (B&W, cards unsplit, screen chrome hidden), in
 * one of three print layouts:
 *
 *  - standard — 2×2 US Letter grid (4 cards per page) at the card's full
 *    size (3.7in × 4.9in);
 *  - compact — 3×3 grid (9 cards per page) with shrunken cards (2.6in ×
 *    3.1in, content zoomed 0.6);
 *  - dense — 3×4 grid (12 cards per page) with smaller cards (2.6in ×
 *    2.5in, content zoomed 0.55, tighter 0.1in print margins) for the
 *    densest pocket-size sheets; the purchaser/admin print pages offer the
 *    choice, the public page stays standard.
 *
 * Each card leads with the wish ID + logo oversized for distance
 * readability — the ID block takes ~2/3 of the card width, the logo the
 * remaining 1/3. The family-wish card keeps a heavier green border so the
 * two card styles stay distinguishable in B&W. The purchaser/admin sheets
 * can optionally print the purchased location + purchaser note under the
 * size/color lines (the `showPurchase` flag on `WishCardView`).
 */

import type { ReactNode } from "react";
import type { DonorWishSummary, PersonRole, WishCardFamily, WishType } from "../types";
import { personRoleLabel } from "../types";
import { Logo } from "./Logo";

/* ------------------------------------------------------------------ */
/* Card model                                                          */
/* ------------------------------------------------------------------ */

export interface WishCard {
  /** Stable React key — the wish's id (the family-wish card uses its wish id too). */
  key: string;
  kind: "person" | "family";
  /** The wish's own display ID (owner's flat ID + type suffix, e.g. 3-2-1A;
      family wish: 3-2-F) — rendered with a "#" prefix on the card. */
  display_id: string;
  /** "Son Alice" (personRoleLabel + given name) — person cards only. */
  name: string | null;
  /** Person cards only. */
  age: number | null;
  /** Capitalized wish type ("Practical", "Fun") — null for adult wishes
      (the age line stands on its own) and for family cards. */
  wish_type: string | null;
  description: string;
  size: string | null;
  color: string | null;
  /** Purchaser/admin sheets only (null on the public sheet) — rendered
      only when the print page's "include purchase info" option is on. */
  purchased_where: string | null;
  purchaser_note: string | null;
  /** Purchaser/admin sheets only (null on the public sheet) — when the wish was
      last marked printed. Feeds the sheet's print actions; never printed on the card. */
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

function wishTypeLabel(type: WishType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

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
 * Flatten a family-grouped wish-card response (the assigned-gift sheets)
 * into the printable card set: family blocks in list order, each block
 * leading with its family-wish card (when assigned), then people in id
 * order with each person's wishes in the order the endpoint sent them
 * (practical → fun → adult, then id — the sheet does not re-sort).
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
/* Sheet                                                               */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Print layout                                                        */
/* ------------------------------------------------------------------ */

export type WishCardLayout = "standard" | "compact" | "dense";

/** The toolbar option list — the labels carry the per-page counts. */
export const WISH_CARD_LAYOUT_OPTIONS: { value: WishCardLayout; label: string }[] = [
  { value: "standard", label: "Standard — 4 per page" },
  { value: "compact", label: "Compact — 9 per page" },
  { value: "dense", label: "Dense — 12 per page" },
];

/**
 * Print-layout picker for the sheet toolbars. The option labels are
 * self-describing, so the select ships without a visible label (aria-label
 * only).
 */
export function WishCardLayoutSelect({ value, onChange }: { value: WishCardLayout; onChange: (layout: WishCardLayout) => void }) {
  return (
    <select
      aria-label="Print layout"
      value={value}
      onChange={(e) => onChange(e.target.value as WishCardLayout)}
      className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 transition-colors focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
    >
      {WISH_CARD_LAYOUT_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export interface WishCardSheetProps {
  /** One card element per card (keyed), in print order. */
  children: ReactNode;
  /** Print layout — "standard" (2×2, 4 cards/US Letter page, the default),
      "compact" (3×3, 9 cards/page), or "dense" (3×4, 12 cards/page). */
  layout?: WishCardLayout;
}

/**
 * The wish-card grid plus the print styles that ship with it.
 *
 * Standard: four cards per US Letter page (2×2), on screen and under print
 * media alike. Compact: nine per page (3×3); dense: twelve (3×4). In both
 * dense layouts the card box stays in plain inches (cut lines and the print
 * margins keep their shape) and the card content is zoomed instead, so the
 * screen preview matches the print. The styles are page-agnostic: they
 * target the grid/card classes, the page's `.no-print` chrome, and the
 * page's <main>.
 */
export function WishCardSheet({ children, layout = "standard" }: WishCardSheetProps) {
  return (
    <>
      <div className={layout === "standard" ? "wish-cards-grid" : `wish-cards-grid wish-cards-grid--${layout}`}>{children}</div>
      <style>{`
        /* @page margin 0 — with any margin, the browser draws its print
           header/footer (date, page title, URL) in that space. The visual
           page margins come from the cards' own print margins instead. */
        @page { size: letter; margin: 0; }
        .wish-cards-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 3.7in));
          gap: 0.2in;
          justify-content: center;
        }
        .wish-card {
          min-height: 4.9in;
          /* Keep each card whole — the browser moves it to the next page
             instead of splitting it across pages. */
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
          /* Per-page visual margins: every card carries its own top/bottom
             margin — block-level padding/margin would only apply at the
             sheet's start/end, not on each page. 2 rows × (4.9in + 2×0.25in)
             = 10.8in < 11in, so the 2×2 grid still fits per US Letter page. */
          .wish-cards-grid { row-gap: 0; }
          /* B&W print — the family card keeps a heavier border so the two
             card styles stay distinguishable without color. */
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

export function WishCardView({ card, showPurchase = false }: { card: WishCard; showPurchase?: boolean }) {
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
          <p className="mt-3 flex-1 text-xl font-semibold leading-snug text-gray-900">{card.description}</p>
          <div className="text-lg font-semibold text-green-900">
            <SizeColorLines card={card} />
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
          {card.wish_type ? ` · ${card.wish_type}` : ""}
        </p>
        <p className="mt-3 flex-1 text-xl font-semibold leading-snug text-gray-900">{card.description}</p>
        <div className="text-lg font-semibold text-gray-900">
          <SizeColorLines card={card} />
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

/** Purchased location + purchaser note lines — both always shown (the
    purchaser/admin sheets' "include purchase info" print option), each
    pre-filled where the wish already has it, bare otherwise so the shopper
    can write it in while shopping and enter it on the site later. */
function PurchaseLines({ card }: { card: WishCard }) {
  return (
    <>
      <p>{card.purchased_where ? `Purchased where: ${card.purchased_where}` : "Purchased where:"}</p>
      <p>{card.purchaser_note ? `Purchaser note: ${card.purchaser_note}` : "Purchaser note:"}</p>
    </>
  );
}
