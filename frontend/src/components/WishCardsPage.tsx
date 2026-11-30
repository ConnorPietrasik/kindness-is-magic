/**
 * WishCardsPage — shared printable wish-card sheet page.
 *
 * Used by the purchaser's sheet (every wish assigned to them), the admin's
 * own sheet ("My Assigned Gifts"), and the admin's Manage-Wishes selection
 * sheet: same header, toolbar (the standard/compact/dense print-layout
 * option plus the include-purchase-info option), states, and the
 * `WishCardSheet` grid with its print styles. The page is read-only — print
 * and attach each card to its gift.
 *
 * The include-purchase-info option (off by default) adds a purchased-where
 * + purchaser-note line to every card — pre-filled where the wish already
 * has them, bare otherwise so the shopper can write them in while shopping
 * and enter them on the site later.
 *
 * An optional `?wish_ids=1,2,3` URL param restricts the sheet to those
 * wishes (single/batch print from the list pages); without it the sheet
 * covers the user's whole assignment. Parsing mirrors AdminPackingSlips.
 *
 * The endpoint sends family blocks in the assigned-gifts list's grouped
 * default order (re-sorting the list does not change the sheet), each
 * leading with its family-wish card (when assigned), then people in id
 * order with each person's wishes in practical → fun → adult order.
 * No family PII — the cards are keyed by display IDs.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { WishCardFamily } from "../types";
import { Button } from "./Button";
import { BackLink, HeaderBar } from "./HeaderBar";
import { PageError } from "./PageError";
import { PageSpinner } from "./Spinner";
import { buildWishCardsFromGroups, type WishCardLayout, WishCardLayoutSelect, WishCardSheet, WishCardView } from "./WishCards";

export interface WishCardsPageProps {
  /** Fetch the family-grouped wish-card data. *wishIds* (when set) restricts the sheet to those wishes. */
  listFn: (wishIds?: number[]) => Promise<WishCardFamily[]>;
  /** React Query key for the sheet (the wish IDs are appended so selections never share the all-sheet cache). */
  queryKey: readonly unknown[];
  /** Back-link destination (header and error state) — the list page the print was launched from. */
  backTo: string;
  /** Back-link label (e.g. "Assigned Gifts", "My Assigned Gifts", "Manage Wishes"). */
  backLabel: string;
}

export function WishCardsPage({ listFn, queryKey, backTo, backLabel }: WishCardsPageProps) {
  // Print layout — local UI state (the sheet is print-only; the choice is not
  // server data and is not persisted).
  const [layout, setLayout] = useState<WishCardLayout>("standard");
  // Include purchase info — local UI state, like the layout: off by default,
  // not persisted. Adds a purchased-where + purchaser-note line to every card
  // (pre-filled where set, bare for handwriting otherwise).
  const [showPurchase, setShowPurchase] = useState(false);
  // Optional selection from the list pages' print actions (comma-separated;
  // non-numeric junk is dropped, mirroring AdminPackingSlips). A param that
  // parses to nothing (absent or whitespace-only) means "no selection" —
  // same fetch and copy as no param.
  const [searchParams] = useSearchParams();
  const wishIdsParam = searchParams.get("wish_ids");
  const parsedWishIds = wishIdsParam
    ? wishIdsParam
        .split(",")
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => !Number.isNaN(n))
    : undefined;
  const wishIds = parsedWishIds && parsedWishIds.length > 0 ? parsedWishIds : undefined;
  const isSelected = (wishIds?.length ?? 0) > 0;

  const { data, isLoading, isError, error } = useQuery({
    queryKey: [...queryKey, wishIds],
    queryFn: () => listFn(wishIds),
  });

  if (isLoading) return <PageSpinner />;

  if (isError || !data) {
    return (
      <div className="min-h-screen bg-slate-50">
        <HeaderBar className="no-print" left={<BackLink to={backTo} label={backLabel} />} />
        <PageError
          error={error}
          heading="Unable to Load Wish Cards"
          fallback="Unable to load your wish cards. Please try again."
          to={backTo}
          linkLabel={`← Back to ${backLabel.toLowerCase()}`}
        />
      </div>
    );
  }

  const cards = buildWishCardsFromGroups(data);

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar className="no-print" left={<BackLink to={backTo} label={backLabel} />} />

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* No-print toolbar */}
        <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">Wish Cards</h1>
            <p className="mt-1 text-sm text-gray-600">
              {isSelected
                ? "One card per selected wish — grouped by family. Print and attach each card to its gift."
                : "One card per gift you are assigned — grouped by family, in your assigned gifts list's default order. Print and attach each card to its gift."}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              The numbers are each person's individual ID, and the final letter is the wish type.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="show-purchase" className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
              <input
                id="show-purchase"
                type="checkbox"
                checked={showPurchase}
                onChange={(e) => setShowPurchase(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              Include purchase info
            </label>
            <WishCardLayoutSelect value={layout} onChange={setLayout} />
            <Button variant="secondary" onClick={() => window.print()}>
              🖨️ Print
            </Button>
          </div>
        </div>

        {cards.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">{isSelected ? "No cards to print." : "No wishes to print yet."}</p>
            <p className="mt-1 text-sm text-gray-400">
              {isSelected ? "The wish selection is empty." : "No wishes are assigned to you right now."}
            </p>
          </div>
        ) : (
          <WishCardSheet layout={layout}>
            {cards.map((card) => (
              <WishCardView key={card.key} card={card} showPurchase={showPurchase} />
            ))}
          </WishCardSheet>
        )}
      </main>
    </div>
  );
}
