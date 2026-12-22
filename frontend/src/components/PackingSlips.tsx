/** PackingSlipsView — print-optimized packing slip rendering for the admin page (all fully-approved families, optional family_ids filter). Compact packs families per page; full gives each family a page. */

import { formatApiError } from "../lib/utils";
import type { PackingSlipItem, WishSummary, WishType } from "../types";
import { wishTypeLabel } from "../types";
import { wishText } from "./WishCell";

/* ------------------------------------------------------------------ */
/* Slip size                                                           */
/* ------------------------------------------------------------------ */

/** Compact packs several slips per page; full gives each family a page. */
export type PackingSlipSize = "compact" | "full";

export const PACKING_SLIP_SIZE_OPTIONS: { value: PackingSlipSize; label: string }[] = [
  { value: "compact", label: "Compact — multiple per page" },
  { value: "full", label: "Full — one family per page" },
];

/** Slip-size picker for the packing slips page's toolbar. */
export function PackingSlipSizeSelect({ value, onChange }: { value: PackingSlipSize; onChange: (size: PackingSlipSize) => void }) {
  return (
    <select
      aria-label="Slip size"
      value={value}
      onChange={(e) => onChange(e.target.value as PackingSlipSize)}
      className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 transition-colors focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
    >
      {PACKING_SLIP_SIZE_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* PackingSlipsView                                                    */
/* ------------------------------------------------------------------ */

export interface PackingSlipsViewProps {
  /** Query data. Pages render `PageSpinner` themselves while loading. */
  data: PackingSlipItem[] | undefined;
  isError: boolean;
  error: unknown;
  /** Context line shown under "No packing slips found." */
  emptyMessage: string;
  /** Print density — compact (default) packs families per page; full is one family per page. */
  size?: PackingSlipSize;
}

export function PackingSlipsView({ data, isError, error, emptyMessage, size = "compact" }: PackingSlipsViewProps) {
  return (
    <>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {isError || !data ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">{formatApiError(error, "Unable to load packing slips. Please try again.")}</p>
          </div>
        ) : data.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">No packing slips found.</p>
            <p className="mt-1 text-sm text-gray-400">{emptyMessage}</p>
          </div>
        ) : (
          <div className={`packing-slip-list packing-slip-list--${size} ${size === "full" ? "space-y-12" : "space-y-8"}`}>
            {data.map((family) => (
              <PackingSlipCard key={family.id} family={family} size={size} />
            ))}
          </div>
        )}
      </main>

      {/* Print styles — landscape, B&W, hide chrome; compact packs families per page, full gives each family a page */}
      <style>{`
        /* Fixed-layout list — column widths set once, text wraps in place.
           Borderless: rows are separated by whitespace, not rules. */
        .packing-slip-table {
          table-layout: fixed;
          border-collapse: collapse;
          width: 100%;
        }
        /* Column labels — quiet small caps, one hairline under them */
        .packing-slip-th {
          padding: 0 8px 6px 0;
          font-size: 10px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: #9ca3af;
          text-align: left;
          border-bottom: 1px solid #e5e7eb;
        }
        /* One line per gift — airy, and top-aligned so a gift that wraps
           keeps its box on the line it starts */
        .packing-slip-td {
          padding: 7px 8px 7px 0;
          vertical-align: top;
          line-height: 1.35;
          word-wrap: break-word;
          overflow-wrap: break-word;
        }
        /* Tick column — narrow, box centered in it */
        .packing-slip-th-check,
        .packing-slip-td-check {
          width: 28px;
          padding-left: 0;
          padding-right: 0;
          text-align: center;
        }
        /* ID column — the gift's reference, content-width */
        .packing-slip-th-id,
        .packing-slip-td-id {
          width: 40px;
          padding-left: 0;
        }
        /* Person column — fixed so the gift text starts on one line */
        .packing-slip-col-person {
          width: 160px;
        }
        /* Tick box — an empty square to tick by hand on the printed sheet.
           Purely decorative (aria-hidden): the paper is the working copy, so
           nothing tracks a tick here. */
        .packing-slip-check {
          display: inline-block;
          width: 16px;
          height: 16px;
          border: 1.5px solid #111827;
          border-radius: 3px;
          vertical-align: middle;
        }
        /* Gift ID — the wish's family-scoped reference ("1A", "3B", "1X"),
           the ID that matches the wish cards and the purchaser's list */
        .packing-slip-gift-id {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-weight: 700;
        }
        .packing-slip-person-age {
          color: #9ca3af;
          font-size: 0.85em;
        }
        /* Wish type tag ("Adult", "Practical", "Fun") — a label on the line,
           not a column: each line stands on its own now */
        .packing-slip-gift-type {
          margin-right: 6px;
          font-size: 10px;
          font-weight: 600;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #9ca3af;
        }
        /* Full on screen — labels scale with the larger table type
           (print overrides below win in print) */
        .packing-slip-list--full .packing-slip-th {
          font-size: 12px;
        }
        .packing-slip-list--full .packing-slip-gift-type {
          font-size: 12px;
        }
        @page { size: landscape; margin: 8mm; }
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; color: black !important; }
          header { display: none !important; }
          main { padding: 0 !important; max-width: none !important; }
          /* Keep each family's slip unsplit, so the browser moves the
             whole card to the next page when it doesn't fit. (A card
             taller than a full page will still split.) */
          .packing-slip-card {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          /* Compact: pack multiple families per page — never force a page
             break after a card. A real cutting gap: 24px ≈ 0.25in of
             blank paper between slips, so scissors clear the previous
             slip's outline. Screen spacing comes from space-y-8
             (margin-block-end), which these physical longhands override. */
          .packing-slip-list--compact .packing-slip-card {
            margin-top: 24px !important;
            margin-bottom: 0 !important;
            padding: 10px 12px !important;
            /* The slip's outline is the cut line — and the only border on
               the sheet. */
            border: 1px solid #000 !important;
          }
          .packing-slip-list--compact .packing-slip-card:first-child {
            margin-top: 0 !important;
          }
          /* Tighter print density — smaller family ID, compact lines */
          .packing-slip-list--compact .packing-slip-family-id {
            font-size: 18px !important;
            line-height: 1.2;
          }
          .packing-slip-list--compact .packing-slip-th {
            padding-bottom: 4px;
          }
          .packing-slip-list--compact .packing-slip-td {
            padding-top: 5px;
            padding-bottom: 5px;
          }
          /* Tick box prints as a crisp, tickable square */
          .packing-slip-list--compact .packing-slip-check {
            width: 14px;
            height: 14px;
            border-radius: 2px;
            border-width: 1px;
          }
          /* Full: one family per page, filling it — 7.6in is just under
             the printable height of both Letter (8.5in) and A4 (8.27in)
             landscape after 8mm margins. The card is a flex column so the
             table stretches to fill the page, distributing the extra
             height across the rows. The last card must not force a
             blank trailing page. */
          .packing-slip-list--full .packing-slip-card {
            min-height: 7.6in;
            display: flex;
            flex-direction: column;
            margin-top: 0 !important;
            margin-bottom: 0 !important;
            padding: 24px 28px !important;
            border: 1px solid #000 !important;
            break-after: page;
            page-break-after: always;
          }
          .packing-slip-list--full .packing-slip-card:last-child {
            break-after: auto;
            page-break-after: auto;
          }
          .packing-slip-list--full .packing-slip-family-id {
            font-size: 36px !important;
            line-height: 1.2;
          }
          .packing-slip-list--full .packing-slip-table {
            flex: 1;
            font-size: 22px !important;
          }
          .packing-slip-list--full .packing-slip-th {
            padding-bottom: 8px;
            font-size: 16px;
          }
          .packing-slip-list--full .packing-slip-td {
            padding-top: 10px;
            padding-bottom: 10px;
          }
          .packing-slip-list--full .packing-slip-gift-type {
            font-size: 16px;
          }
          /* Wider tick column so the 26px box keeps the same 7px gutter
             each side it has in compact (14px box in a 28px column) */
          .packing-slip-list--full .packing-slip-th-check,
          .packing-slip-list--full .packing-slip-td-check {
            width: 40px;
          }
          .packing-slip-list--full .packing-slip-check {
            width: 26px;
            height: 26px;
            border-radius: 3px;
            border-width: 1.5px;
          }
          /* Force B&W — strip backgrounds, use black borders */
          * {
            background: transparent !important;
            color: black !important;
            border-color: black !important;
            text-shadow: none !important;
            box-shadow: none !important;
          }
          a { text-decoration: underline !important; }
          /* No cell grid: the slip outline is the only black border, with a
             soft rule under the column labels to hold the list together. */
          .packing-slip-table { border: none !important; }
          .packing-slip-td { border: none !important; }
          .packing-slip-th { border-bottom: 1px solid #9ca3af !important; }
        }
      `}</style>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Gift ordering                                                       */
/* ------------------------------------------------------------------ */

/** Print order of a person's gifts: practical, then fun, then adult — the
 *  same order the wish cards use (PERSON_WISH_ORDER). */
const GIFT_TYPE_ORDER: Record<WishType, number> = { practical: 0, fun: 1, adult: 2, family: 3 };

function giftsInPrintOrder(wishes: WishSummary[]): WishSummary[] {
  return [...wishes].sort((a, b) => GIFT_TYPE_ORDER[a.type] - GIFT_TYPE_ORDER[b.type]);
}

/**
 * The family wish's ID on a slip.
 *
 * A wish's display ID is its owner's ID plus a type suffix (backend
 * `wish_display_id`): a person's wishes read "1A" (practical), "1B" (fun),
 * "1X" (adult), and the family's wish is the family's own ID + "-F". A slip
 * is scoped to one family, so the family's wish — the family being the owner
 * and the scope — reads as a bare "F".
 */
const FAMILY_WISH_ID = "F";

/* ------------------------------------------------------------------ */
/* PackingSlipCard — single family checklist                           */
/* ------------------------------------------------------------------ */

interface PackingSlipCardProps {
  family: PackingSlipItem;
  size?: PackingSlipSize;
}

function PackingSlipCard({ family, size = "compact" }: PackingSlipCardProps) {
  const full = size === "full";
  const hasPeople = family.people.length > 0;
  const hasRows = hasPeople || family.family_wish !== "";

  return (
    <div className={`packing-slip-card rounded-xl border border-gray-200 bg-white ${full ? "p-8" : "p-5"}`}>
      <h2 className={`packing-slip-family-id font-bold text-gray-900 ${full ? "text-4xl" : "text-2xl"}`}>{family.display_id}</h2>

      {!hasPeople && <p className="mt-1 text-sm text-gray-400">No family members.</p>}

      {/* Fixed layout so long text wraps instead of scrolling */}
      {hasRows && (
        <table className={`packing-slip-table mt-4 ${full ? "text-base" : "text-sm"}`}>
          <thead>
            <tr>
              <th className="packing-slip-th packing-slip-th-check" aria-label="Packed" />
              <th className="packing-slip-th packing-slip-th-id">ID</th>
              <th className="packing-slip-th packing-slip-col-person">Person</th>
              <th className="packing-slip-th">Gift</th>
            </tr>
          </thead>
          <tbody>
            {/* The family wish leads the list — first box, first thing packed */}
            {family.family_wish && (
              <tr>
                <td className="packing-slip-td packing-slip-td-check">
                  <span className="packing-slip-check" aria-hidden="true" />
                </td>
                <GiftIdCell id={FAMILY_WISH_ID} />
                <td className="packing-slip-td font-semibold">Family wish</td>
                <td className="packing-slip-td">{family.family_wish}</td>
              </tr>
            )}

            {/* One line per gift, each carrying the gift's ID and its owner —
                no spanning cell, so no blank gap down the column */}
            {family.people.flatMap((person) => {
              const gifts = giftsInPrintOrder(person.wishes);

              if (gifts.length === 0) {
                return (
                  <tr key={`person-${person.display_id}`}>
                    <td className="packing-slip-td packing-slip-td-check" />
                    <GiftIdCell id={null} />
                    <PersonLabel person={person} />
                    <td className="packing-slip-td text-gray-400">—</td>
                  </tr>
                );
              }

              return gifts.map((wish) => (
                <tr key={`wish-${wish.id}`}>
                  <td className="packing-slip-td packing-slip-td-check">
                    <span className="packing-slip-check" aria-hidden="true" />
                  </td>
                  <GiftIdCell id={wish.display_id} />
                  <PersonLabel person={person} />
                  <td className="packing-slip-td">
                    <span className="packing-slip-gift-type">{wishTypeLabel(wish.type)}</span>
                    {wishText(wish)}
                  </td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* GiftIdCell — the line's gift ID ("F", "1A", "3B", "1X")             */
/* ------------------------------------------------------------------ */

/** The wish's family-scoped display ID — the reference the wish cards and the
    purchaser's list use. Blank on a line with no wish. */
function GiftIdCell({ id }: { id: string | null }) {
  return <td className="packing-slip-td packing-slip-td-id">{id ? <span className="packing-slip-gift-id">{id}</span> : null}</td>;
}

/* ------------------------------------------------------------------ */
/* PersonLabel — the gift's owner: name and age                        */
/* ------------------------------------------------------------------ */

interface PersonLabelProps {
  person: PackingSlipItem["people"][number];
}

function PersonLabel({ person }: PersonLabelProps) {
  return (
    <td className="packing-slip-td">
      <span className="font-medium">{person.given_name}</span>{" "}
      <span className="packing-slip-person-age">
        <span aria-hidden="true">·</span> {person.age}
      </span>
    </td>
  );
}
