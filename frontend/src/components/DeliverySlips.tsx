/** DeliverySlipsView — shared print-optimized delivery slip rendering. */

import { useLayoutEffect, useRef, useState } from "react";
import { chooseSlipColumns, deliveryMethodLabel, deliveryTimeLabel, formatApiError, formatDay } from "../lib/utils";
import type { DeliverySlipItem } from "../types";

/* ------------------------------------------------------------------ */
/* Slip size                                                           */
/* ------------------------------------------------------------------ */

/** Compact packs several slips per page; full gives each family a page. */
export type DeliverySlipSize = "compact" | "full";

export const DELIVERY_SLIP_SIZE_OPTIONS: { value: DeliverySlipSize; label: string }[] = [
  { value: "compact", label: "Compact — multiple per page" },
  { value: "full", label: "Full — one family per page" },
];

/** Slip-size picker for the slip pages' toolbars. */
export function DeliverySlipSizeSelect({ value, onChange }: { value: DeliverySlipSize; onChange: (size: DeliverySlipSize) => void }) {
  return (
    <select
      aria-label="Slip size"
      value={value}
      onChange={(e) => onChange(e.target.value as DeliverySlipSize)}
      className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 transition-colors focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
    >
      {DELIVERY_SLIP_SIZE_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* DeliverySlipsView                                                   */
/* ------------------------------------------------------------------ */

export interface DeliverySlipsViewProps {
  /** Query data. Pages render `PageSpinner` themselves while loading. */
  data: DeliverySlipItem[] | undefined;
  isError: boolean;
  error: unknown;
  /** Context line shown under "No delivery slips found." */
  emptyMessage: string;
  /** Print density — compact (default) packs columns; full is one family per page. */
  size?: DeliverySlipSize;
}

export function DeliverySlipsView({ data, isError, error, emptyMessage, size = "compact" }: DeliverySlipsViewProps) {
  const measureRef = useRef<HTMLDivElement>(null);
  const [longestCardWidth, setLongestCardWidth] = useState(0);
  // The data array the probe was last measured against. The probe renders
  // only while `data` is newer than that — one commit per fetch. The layout
  // effect reads its width and drops the probe before paint, so the
  // steady-state DOM contains each slip exactly once (no duplicated text
  // for screen readers or tests).
  const [measuredFor, setMeasuredFor] = useState<DeliverySlipItem[] | null>(null);

  useLayoutEffect(() => {
    if (size !== "compact" || data == null || data.length === 0 || measuredFor === data) return;
    const probe = measureRef.current;
    if (!probe) return;
    // The probe renders the same cards with white-space: nowrap in a
    // max-content box, so its width is the longest card's longest line —
    // the width a column needs to show any card without wrapping.
    setLongestCardWidth(probe.offsetWidth);
    setMeasuredFor(data);
  }, [data, measuredFor, size]);

  return (
    <>
      <main className={`mx-auto px-4 py-8 sm:px-6 ${size === "full" ? "max-w-5xl" : "max-w-3xl"}`}>
        {isError || !data ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">{formatApiError(error, "Unable to load delivery slips. Please try again.")}</p>
          </div>
        ) : data.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">No delivery slips found.</p>
            <p className="mt-1 text-sm text-gray-400">{emptyMessage}</p>
          </div>
        ) : (
          <>
            {/* Transient width probe — out of flow, invisible, not printed */}
            {size === "compact" && measuredFor !== data && (
              <div ref={measureRef} aria-hidden className="delivery-slip-measure absolute invisible w-max whitespace-nowrap">
                {data.map((family) => (
                  <DeliverySlipCard key={family.id} family={family} />
                ))}
              </div>
            )}
            {/* Compact: minmax(0, max-content) makes each column exactly as
                wide as its longest card; if the page/screen is narrower than
                the math says, tracks shrink toward 0 and text wraps instead
                of overflowing. Full: one track stretched to the full width. */}
            <div
              className={`delivery-slip-list delivery-slip-list--${size} grid justify-center gap-x-4 ${size === "full" ? "gap-y-12" : "gap-y-8"}`}
              style={{
                gridTemplateColumns:
                  size === "full" ? "minmax(0, 1fr)" : `repeat(${chooseSlipColumns(longestCardWidth)}, minmax(0, max-content))`,
              }}
            >
              {data.map((family) => (
                <DeliverySlipCard key={family.id} family={family} size={size} />
              ))}
            </div>
          </>
        )}
      </main>

      {/* Print styles — portrait, B&W, hide chrome, keep each slip unsplit */}
      <style>{`
        @page { size: portrait; margin: 8mm; }
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; color: black !important; }
          header { display: none !important; }
          main { padding: 0 !important; max-width: none !important; }
          .delivery-slip-measure { display: none !important; }
          /* Tighter print row gap than the screen's gap-y-8 (compact only —
             full cards are separated by page breaks) */
          .delivery-slip-list--compact { row-gap: 16px !important; }
          /* Keep each slip unsplit, so the browser moves the whole card to
             the next page when it doesn't fit. (A card taller than a full
             page will still split.) */
          .delivery-slip-card {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          /* Full: one family per page, filling it — 10.3in is just under
             Letter's printable height (11in − 2×8mm ≈ 10.37in) and also
             fits A4. The last card must not force a blank trailing page. */
          .delivery-slip-list--full .delivery-slip-card {
            min-height: 10.3in;
            break-after: page;
            page-break-after: always;
          }
          .delivery-slip-list--full .delivery-slip-card:last-child {
            break-after: auto;
            page-break-after: auto;
          }
          .delivery-slip-list--full .delivery-slip-family-id {
            font-size: 104px !important;
            line-height: 1;
          }
          .delivery-slip-list--full .delivery-slip-fields {
            font-size: 44px !important;
            line-height: 1.45;
          }
          /* Tighter print density — smaller family ID (compact only) */
          .delivery-slip-list--compact .delivery-slip-family-id {
            font-size: 18px !important;
            line-height: 1.2;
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
        }
      `}</style>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* DeliverySlipCard — single family section                            */
/* ------------------------------------------------------------------ */

interface DeliverySlipCardProps {
  family: DeliverySlipItem;
  size?: DeliverySlipSize;
}

function DeliverySlipCard({ family, size = "compact" }: DeliverySlipCardProps) {
  const full = size === "full";
  return (
    <div className={full ? "delivery-slip-card flex min-h-[80vh] flex-col" : "delivery-slip-card"}>
      {/* Display ID must match the box/packing-slip labels */}
      <h2 className={`delivery-slip-family-id font-bold text-gray-900 ${full ? "text-8xl" : "text-2xl"}`}>{family.display_id}</h2>
      {/* Full: big type spread across the card's height (print CSS sets the
          page-height min-height and matching font sizes; the screen
          min-height above previews it) */}
      <div
        className={
          full
            ? "delivery-slip-fields mt-8 flex flex-1 flex-col justify-between gap-10 text-4xl leading-snug text-gray-700"
            : "delivery-slip-fields mt-1 space-y-0.5 text-sm text-gray-700"
        }
      >
        <p>
          <span className="font-semibold">Family:</span> {family.family_name}
        </p>
        <p>
          <span className="font-semibold">Gifts:</span> {family.gift_count}
        </p>
        {family.delivery_method && (
          <p>
            <span className="font-semibold">Method:</span> {deliveryMethodLabel(family.delivery_method)}
          </p>
        )}
        {(family.delivery_date || family.delivery_time) && (
          <p>
            <span className="font-semibold">Delivery:</span>{" "}
            {[
              family.delivery_date ? formatDay(family.delivery_date) : null,
              family.delivery_time ? deliveryTimeLabel(family.delivery_time) : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
        <p>
          <span className="font-semibold">Address:</span> {family.address}
        </p>
        <p>
          <span className="font-semibold">Contact:</span> {family.contact_name}
        </p>
        {family.phone_number && (
          <p>
            <span className="font-semibold">Phone:</span> {family.phone_number}
          </p>
        )}
      </div>
    </div>
  );
}
