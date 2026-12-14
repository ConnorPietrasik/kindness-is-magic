/**
 * WishCards — shared printable wish-card sheet.
 *
 * Used by the public per-family sheet (FamilyWishCards) and the purchaser's
 * sheet covering every assigned wish (PurchaserWishCards): the same card
 * layout and print styles (B&W, cards unsplit, screen chrome hidden), in
 * one of four print layouts — three grid layouts, plus the pre-printed
 * overlay that only the sheets rendering it offer:
 *
 *  - standard — 2×2 US Letter grid (4 cards per page) at the card's full
 *    size (3.7in × 4.9in);
 *  - compact — 3×3 grid (9 cards per page) with shrunken cards (2.6in ×
 *    3.1in, content zoomed 0.6);
 *  - dense — 3×4 grid (12 cards per page) with smaller cards (2.6in ×
 *    2.5in, content zoomed 0.55, tighter 0.1in print margins) for the
 *    densest pocket-size sheets; the purchaser/admin print pages offer the
 *    choice, the public page stays standard;
 *  - preprinted — not a grid at all: an overlay sheet of bare values, no
 *    logos/labels/borders, positioned to land next to the labels of the
 *    professionally pre-printed cards (see the pre-printed section below).
 *    Only the sheets that render the overlay offer it — the public page
 *    and the blank-card sheet take the grid layouts only.
 *
 * Each card leads with the wish ID + logo oversized for distance
 * readability — the ID block takes ~2/3 of the card width, the logo the
 * remaining 1/3. The family-wish card keeps a heavier green border so the
 * two card styles stay distinguishable in B&W. The purchaser/admin sheets
 * can optionally print the purchased location + purchaser note under the
 * size/color lines (the `showPurchase` flag on `WishCardView`).
 *
 * The same sheets can also print with the wish content left off (the
 * `hideWishes` flag on `WishCardView` and `PreprintedWishCardSheet`) — the ID,
 * the person's name/role and their age stay, while the wish type's word, the
 * description and the size/color lines go — so the final print tags a wrapped
 * gift without giving the wish away. It is the replacement for tearing the
 * wish off a card by hand. The ID's trailing letter still names the type
 * (A/B/X/F); that is what the recipient matches against their own list.
 */

import type { ReactNode } from "react";
import type { DonorWishSummary, PersonRole, WishCardFamily, WishType } from "../types";
import { personRoleLabel, wishTypeLabel } from "../types";
import { Logo } from "./Logo";
import { wishText } from "./WishCell";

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
  /** Bare given name ("Alice") — person cards only; the pre-printed
      overlay prints this ("FAMILY" in its name slot for family cards). */
  given_name: string | null;
  /** The person's family role — person cards only, null for family cards.
      The app stores no gender; the pre-printed overlay prints this role's
      label ("Son", "Cat") in the card's Gender slot, as the owner wants. */
  role: PersonRole | null;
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

/** The grid print layouts — the three densities `WishCardSheet` renders. */
export type WishCardGridLayout = "standard" | "compact" | "dense";

/** Everything the layout picker can offer; "preprinted" is only selectable
    where the options list includes it and the overlay is rendered. */
export type WishCardLayout = WishCardGridLayout | "preprinted";

/** The grid layouts — the option list for grid-only sheet toolbars (the
    labels carry the per-page counts). */
export const WISH_CARD_GRID_LAYOUT_OPTIONS: { value: WishCardGridLayout; label: string }[] = [
  { value: "standard", label: "Standard — 4 per page" },
  { value: "compact", label: "Compact — 9 per page" },
  { value: "dense", label: "Dense — 12 per page" },
];

/** Grid layouts + the pre-printed overlay — for the sheets that render
    `PreprintedWishCardSheet` when "preprinted" is chosen. */
export const WISH_CARD_SHEET_LAYOUT_OPTIONS: { value: WishCardLayout; label: string }[] = [
  ...WISH_CARD_GRID_LAYOUT_OPTIONS,
  { value: "preprinted", label: "Pre-printed cards — 4 per page" },
];

/**
 * Print-layout picker for the sheet toolbars — `options` decides which
 * layouts the page offers, so a grid-only sheet can never select an overlay
 * it doesn't render. The option labels are self-describing, so the select
 * ships without a visible label (aria-label only).
 */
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
  /** One card element per card (keyed), in print order. */
  children: ReactNode;
  /** Grid print layout — "standard" (2×2, 4 cards/US Letter page, the
      default), "compact" (3×3, 9 cards/page), or "dense" (3×4, 12 cards/
      page). The pre-printed overlay is not a grid layout — sheets that
      offer it render `PreprintedWishCardSheet` instead. */
  layout?: WishCardGridLayout;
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

export function WishCardView({
  card,
  showPurchase = false,
  hideWishes = false,
}: {
  card: WishCard;
  showPurchase?: boolean;
  /** Print the card's identifying header only — no wish type word, no wish
      description and no size/color lines. The ID (whose trailing letter still
      carries the type), the name/role and the age stay, so the card still says
      whose gift it is without saying what was wished for. */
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

/* ------------------------------------------------------------------ */
/* Pre-printed card overlay                                            */
/* ------------------------------------------------------------------ */

/**
 * The professionally pre-printed cards (printed by a shop from the owner's
 * PDF) already carry the logo, the field labels, and the card chrome, so
 * this layout prints only the values, positioned to land next to the
 * printed labels. Print at 100% scale, lay the sheet over the pre-printed
 * one, and cut the four cards out together — the slot positions on the page
 * are the alignment reference.
 *
 * Geometry (measured from the pre-printed sheet, US Letter 612×792pt, four
 * 306×396pt quadrants): each card's internal layout is identical, but each sits at a
 * different offset within its quadrant — so every slot carries its own
 * absolute position (PREPRINTED_SLOTS) rather than sharing one template.
 * Field rows sit at fixed offsets from the slot origin; values print in a
 * single column (PREPRINTED_VALUE_LEFT_PT) in Arial matching the labels.
 * `PreprintedPositions` holds the per-slot pt positions the sheet prints at
 * (the sheet page's fine-tune panel edits them; the defaults are the
 * measured positions).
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
 * Card and value-column positions (pt from the page's top-left) — the
 * sheet's "fine-tune" numeric inputs edit these directly, so minor printer
 * alignment can be corrected without touching the code. The defaults are
 * the measured pre-printed positions.
 */
export interface PreprintedPositions {
  /** Left/top position per slot, in slot order (top-left, top-right,
      bottom-left, bottom-right). */
  slots: readonly { left: number; top: number }[];
  /** Left position of the value column, shared by every slot. */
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

/**
 * Deep-frozen: the fine-tune panel's "Reset to default" reuses this exact
 * object, and freezing makes any in-place mutation by a consumer throw
 * (module code is strict) instead of silently poisoning the defaults.
 */
export const DEFAULT_PREPRINTED_POSITIONS: PreprintedPositions = Object.freeze({
  slots: Object.freeze(PREPRINTED_SLOTS.map((s) => Object.freeze({ left: s.left, top: s.top }))),
  valueLeft: PREPRINTED_VALUE_LEFT_PT,
});

type PreprintedField = (typeof PREPRINTED_ROWS)[number]["field"];

/**
 * Split a wish display ID into the card's two ID slots: the family ID (the
 * first two segments, e.g. `3-2`) and the scoped ID (the rest, e.g. `1A`
 * / `F`) — the card must not repeat the family prefix in both. IDs that
 * don't split into ≥ 3 segments (degraded `0` owner IDs) fall back to
 * family `0` and the full ID as the scoped value.
 */
export function splitPreprintedIds(displayId: string): { familyId: string; scopedId: string } {
  const parts = displayId.split("-");
  if (parts.length < 3) return { familyId: "0", scopedId: displayId };
  return { familyId: parts.slice(0, 2).join("-"), scopedId: parts.slice(2).join("-") };
}

/** Chunk the cards into pages of `perPage` (the sheet renders one page per
    chunk). `perPage` is clamped to at least 1 — a zero/negative size would
    never advance the loop. */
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
  /** The cards in print order — chunked into pages of four, top-left →
      bottom-right within each page. */
  cards: WishCard[];
  /** Card and value-column positions (default: the measured positions). */
  positions?: PreprintedPositions;
  /** Leave the pre-printed "Wish:" line blank — the sheet prints the family,
      ID, name, gender (role) and age values only, so the gift stays a surprise. */
  hideWishes?: boolean;
}

/**
 * The pre-printed overlay sheet: bare value blocks absolutely positioned at
 * the four measured slots on each 8.5×11in page. Ships its own print styles
 * (@page margin 0, per-page breaks, screen chrome hidden) — only one sheet
 * type is mounted at a time, so they never collide with the grid sheet's.
 */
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
              // Sanitization guarantees one position per slot and the chunk
              // size equals the slot count, so the fallbacks are unreachable
              // — they only satisfy the index types.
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
