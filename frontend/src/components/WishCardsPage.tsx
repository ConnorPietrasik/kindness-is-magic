/**
 * WishCardsPage — shared printable wish-card sheet page.
 *
 * Used by the purchaser's sheet (every wish assigned to them), the admin's
 * own sheet ("My Assigned Gifts"), and the admin's Manage-Wishes selection
 * sheet: same header, toolbar (the standard/compact/dense/pre-printed
 * print-layout option plus the include-purchase-info option, the latter
 * hidden for the pre-printed overlay), states, and the `WishCardSheet`
 * grid with its print styles — or, in the pre-printed layout, the
 * `PreprintedWishCardSheet` value overlay for the professionally printed
 * cards. Wish content is not edited
 * here — print and attach each card to its gift.
 *
 * The include-purchase-info option (off by default) adds a purchased-where
 * + purchaser-note line to every card — pre-filled where the wish already
 * has them, bare otherwise so the shopper can write them in while shopping
 * and enter them on the site later.
 *
 * The hide-wish-details option (off by default) prints the cards' identifying
 * header only — ID, the person's name/role and their age — with no wish type
 * word, no wish description and no size/color lines, so the final print can tag
 * a wrapped gift without giving the wish away. It applies to the pre-printed
 * overlay too (that layout simply leaves the shop card's "Wish:" line blank),
 * unlike the purchase-info option, which the overlay has no fields for.
 *
 * An optional `?wish_ids=1,2,3` URL param restricts the sheet to those
 * wishes (single/batch print from the list pages); without it the sheet
 * covers the user's whole assignment. Parsing mirrors AdminPackingSlips.
 *
 * The endpoint sends family blocks grouped by referrer — the assigned-gifts
 * list's grouped default order (re-sorting the list does not change the
 * sheet) — each leading with its family-wish card (when assigned), then
 * people in id order with each person's wishes in practical → fun → adult
 * order. No family PII — the cards are keyed by display IDs.
 *
 * Print tracking: nothing is stamped when the sheet loads — the GETs are
 * pure reads. Any print of the sheet (the Print button or Ctrl+P / the
 * browser print menu) closes the print dialog with an `afterprint` window
 * event, and that single listener opens a confirm popup ("Printed these
 * cards?") — browsers can't report whether the user actually printed or
 * cancelled, so the popup resolves it. Confirming marks every wish on the
 * sheet printed (`printed_at = now`) via the batch mark endpoint.
 * "Mark unprinted (n)" in the toolbar (shown when any sheet wish is
 * already marked) clears the stamp via the batch unmark endpoint. Both
 * invalidate the sheet + list queries; failures surface as error toasts
 * (the confirm dialog stays open so the user can retry). The cards
 * themselves never display a print timestamp.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useToast } from "../context/ToastContext";
import { usePersistentState } from "../hooks/usePersistentState";
import type { WishCardFamily } from "../types";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { ConfirmDialog } from "./ConfirmDialog";
import { BackLink, HeaderBar } from "./HeaderBar";
import { MutationErrors } from "./MutationErrors";
import { PageError } from "./PageError";
import { PageSpinner } from "./Spinner";
import {
  buildWishCardsFromGroups,
  DEFAULT_PREPRINTED_POSITIONS,
  PREPRINTED_SLOT_LABELS,
  type PreprintedPositions,
  PreprintedWishCardSheet,
  WISH_CARD_SHEET_LAYOUT_OPTIONS,
  type WishCardLayout,
  WishCardLayoutSelect,
  WishCardSheet,
  WishCardView,
} from "./WishCards";

/** Storage key for the pre-printed layout's edited card positions. */
const PREPRINTED_POSITIONS_KEY = "kim:print:preprintedPositions";

/** Narrow stored positions to finite numbers; a malformed slot list falls
    back to the measured defaults (a length change means the slots no longer
    match, and individual bad coordinates fall back to their measured spot). */
function sanitizePreprintedPositions(raw: unknown): Partial<PreprintedPositions> {
  const r = raw as Record<string, unknown>;
  const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const result: Partial<PreprintedPositions> = {};
  const valueLeft = finite(r.valueLeft);
  if (valueLeft !== undefined) result.valueLeft = valueLeft;
  const storedSlots = r.slots;
  if (Array.isArray(storedSlots) && storedSlots.length === DEFAULT_PREPRINTED_POSITIONS.slots.length) {
    result.slots = storedSlots.map((s, i) => {
      const fallback = DEFAULT_PREPRINTED_POSITIONS.slots[i] ?? { left: 0, top: 0 };
      const so = (s ?? {}) as Record<string, unknown>;
      return { left: finite(so.left) ?? fallback.left, top: finite(so.top) ?? fallback.top };
    });
  }
  return result;
}

export interface WishCardsPageProps {
  /** Fetch the family-grouped wish-card data. *wishIds* (when set) restricts the sheet to those wishes. */
  listFn: (wishIds?: number[]) => Promise<WishCardFamily[]>;
  /** React Query key for the sheet (the wish IDs are appended so selections never share the all-sheet cache). */
  queryKey: readonly unknown[];
  /** Back-link destination (header and error state) — the list page the print was launched from. */
  backTo: string;
  /** Back-link label (e.g. "Assigned Gifts", "My Assigned Gifts", "Manage Wishes"). */
  backLabel: string;
  /**
   * Page heading — defaults to "Wish Cards". The admin's own sheet passes
   * "My Wish Cards" because its dashboard also carries the "Blank Wish Cards"
   * tile, and the two must not read as the same thing; a purchaser has only one
   * wish-card sheet, so their heading needs no qualifier.
   */
  title?: string;
  /** Batch-mark every wish on the sheet as printed (the role's batch-mark-printed endpoint). */
  markPrintedFn: (wishIds: number[]) => Promise<unknown>;
  /** Batch-clear the printed mark for every wish on the sheet (the role's batch-unmark-printed endpoint). */
  unmarkPrintedFn: (wishIds: number[]) => Promise<{ unprinted_count: number }>;
  /** List query keys to invalidate after a print-mark change (the sheet's own key is invalidated too). */
  invalidationKeys: (string | readonly string[])[];
}

export function WishCardsPage({
  listFn,
  queryKey,
  backTo,
  backLabel,
  title = "Wish Cards",
  markPrintedFn,
  unmarkPrintedFn,
  invalidationKeys,
}: WishCardsPageProps) {
  // Print layout — local UI state (the sheet is print-only; the choice is not
  // server data and is not persisted).
  const [layout, setLayout] = useState<WishCardLayout>("standard");
  // Include purchase info — local UI state, like the layout: off by default,
  // not persisted. Adds a purchased-where + purchaser-note line to every card
  // (pre-filled where set, bare for handwriting otherwise).
  const [showPurchase, setShowPurchase] = useState(false);
  // Hide wish details — local UI state, off by default, not persisted. Prints
  // the card header only (ID, name/role/age) so the gift stays a surprise.
  // Independent of the option above: a card can carry blank write-in
  // purchase lines with no wish on it.
  const [hideWishes, setHideWishes] = useState(false);
  // Pre-printed card positions — persisted (localStorage), unlike the
  // layout: printer alignment is a standing property of the setup. The
  // values are absolute pt positions, defaulting to the measured
  // pre-printed spots.
  const [positions, setPositions] = usePersistentState<PreprintedPositions>(
    PREPRINTED_POSITIONS_KEY,
    DEFAULT_PREPRINTED_POSITIONS,
    sanitizePreprintedPositions
  );
  const [positionsOpen, setPositionsOpen] = useState(false);
  // Post-print confirmation + mark-unprinted confirmation (local UI state).
  const [printConfirmOpen, setPrintConfirmOpen] = useState(false);
  const [unmarkConfirmOpen, setUnmarkConfirmOpen] = useState(false);
  const queryClient = useQueryClient();
  const toast = useToast();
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
  // The pre-printed overlay prints bare values onto the professionally
  // printed cards — no purchase-info lines (the cards have no such fields).
  const isPreprinted = layout === "preprinted";

  const { data, isLoading, isError, error } = useQuery({
    queryKey: [...queryKey, wishIds],
    queryFn: () => listFn(wishIds),
  });

  // The sheet's cards and, from them, the print-action inputs: every wish on
  // the sheet (card key = wish id) and how many are already marked printed.
  const cards = data ? buildWishCardsFromGroups(data) : [];
  const sheetWishIds = cards.map((card) => Number(card.key));
  const markedCount = cards.filter((card) => card.printed_at !== null).length;

  // afterprint listener — the single path to the post-print popup, covering
  // the Print button, Ctrl+P, and the browser print menu alike (the event
  // fires when the print dialog closes, for any print of this document).
  // Idempotent: it opens the popup only when the sheet has cards and the
  // popup isn't already open (some browsers fire the print events more than
  // once per cycle). Refs keep the once-registered listener current.
  const cardsRef = useRef(cards);
  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  const printConfirmOpenRef = useRef(printConfirmOpen);
  useEffect(() => {
    printConfirmOpenRef.current = printConfirmOpen;
  }, [printConfirmOpen]);
  useEffect(() => {
    const onAfterPrint = () => {
      if (cardsRef.current.length === 0 || printConfirmOpenRef.current) return;
      setPrintConfirmOpen(true);
    };
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, []);

  // Sheet + list queries refresh after either mutation (the sheet's root key
  // prefix-matches the actual sheet query key, which appends the wish IDs).
  const invalidateAfterPrintMark = () => {
    [...invalidationKeys, queryKey].forEach((key) => {
      queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] });
    });
  };

  // Mark-printed mutation (post-print popup confirmation)
  const markPrintedMut = useMutation({
    mutationFn: () => markPrintedFn(sheetWishIds),
    onSuccess: () => {
      invalidateAfterPrintMark();
      setPrintConfirmOpen(false);
      toast.success(`${sheetWishIds.length} card${sheetWishIds.length > 1 ? "s" : ""} marked as printed`);
    },
  });

  // Mark-unprinted mutation (toolbar action, opens after confirmation) —
  // the toast reports the server's count (wishes actually cleared), not the
  // sheet's marked count at render time
  const unmarkPrintedMut = useMutation({
    mutationFn: () => unmarkPrintedFn(sheetWishIds),
    onSuccess: (data) => {
      invalidateAfterPrintMark();
      setUnmarkConfirmOpen(false);
      toast.success(`${data.unprinted_count} card${data.unprinted_count > 1 ? "s" : ""} marked unprinted`);
    },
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

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar className="no-print" left={<BackLink to={backTo} label={backLabel} />} />

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* No-print toolbar */}
        <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
            <p className="mt-1 text-sm text-gray-600">
              {isPreprinted
                ? isSelected
                  ? "Values only — print this sheet at 100% scale and lay it over the pre-printed cards, one card per selected wish."
                  : "Values only — print this sheet at 100% scale and lay it over the pre-printed cards, one card per gift you are assigned."
                : hideWishes
                  ? isSelected
                    ? "One card per selected wish — ID and who it's for, no wish details. Print and attach each card to its gift."
                    : "One card per gift you are assigned — ID and who it's for, no wish details. Print and attach each card to its gift."
                  : isSelected
                    ? "One card per selected wish — grouped by family. Print and attach each card to its gift."
                    : "One card per gift you are assigned — grouped by family, in your assigned gifts list's default order. Print and attach each card to its gift."}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {isPreprinted
                ? "Set the print dialog to actual size (100%, no margins). Family# is the family's ID; ID# is the wish's position within the family (the final letter is the wish type)."
                : "The numbers are each person's individual ID, and the final letter is the wish type."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {markedCount > 0 && (
              <Button variant="secondary" onClick={() => setUnmarkConfirmOpen(true)}>
                Mark unprinted ({markedCount})
              </Button>
            )}
            {!isPreprinted && (
              <label htmlFor="show-purchase" className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
                <Checkbox id="show-purchase" checked={showPurchase} onChange={(e) => setShowPurchase(e.target.checked)} />
                Include purchase info
              </label>
            )}
            <label htmlFor="hide-wishes" className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
              <Checkbox id="hide-wishes" checked={hideWishes} onChange={(e) => setHideWishes(e.target.checked)} />
              Hide wish details
            </label>
            <WishCardLayoutSelect value={layout} onChange={setLayout} options={WISH_CARD_SHEET_LAYOUT_OPTIONS} />
            <Button variant="secondary" onClick={() => window.print()}>
              🖨️ Print
            </Button>
          </div>
        </div>

        {/* Pre-printed fine-tune panel — absolute pt positions for the
            slots and the value column (defaults: the measured positions),
            so minor printer alignment can be corrected without touching
            the code. Applied live to the (WYSIWYG) preview. */}
        {isPreprinted && (
          <div className="no-print mb-6 rounded-xl border border-gray-200 bg-white shadow-sm">
            <button
              type="button"
              onClick={() => setPositionsOpen((open) => !open)}
              aria-expanded={positionsOpen}
              className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-gray-700"
            >
              Fine-tune card positions
              <span aria-hidden="true">{positionsOpen ? "▴" : "▾"}</span>
            </button>
            {positionsOpen && (
              <div className="border-t border-gray-200 px-4 py-4">
                <p className="mb-3 text-xs text-gray-500">
                  Set each card and the value column position in points (1/72 in) — the defaults are the measured pre-printed positions.
                  Adjustments apply to this preview and to print, and are remembered in this browser.
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {PREPRINTED_SLOT_LABELS.map((label, i) => (
                    <div key={label} className="flex items-end gap-3">
                      <span className="w-28 pb-1.5 text-sm font-medium text-gray-700">{label}</span>
                      <PositionInput
                        label="Left"
                        inputLabel={`${label} left`}
                        value={positions.slots[i]?.left ?? 0}
                        onChange={(left) =>
                          setPositions((prev) => ({
                            ...prev,
                            slots: prev.slots.map((slot, j) => (j === i ? { ...slot, left } : slot)),
                          }))
                        }
                      />
                      <PositionInput
                        label="Top"
                        inputLabel={`${label} top`}
                        value={positions.slots[i]?.top ?? 0}
                        onChange={(top) =>
                          setPositions((prev) => ({
                            ...prev,
                            slots: prev.slots.map((slot, j) => (j === i ? { ...slot, top } : slot)),
                          }))
                        }
                      />
                    </div>
                  ))}
                  <div className="flex items-end gap-3">
                    <span className="w-28 pb-1.5 text-sm font-medium text-gray-700">Values</span>
                    <PositionInput
                      label="Left (all)"
                      inputLabel="Value column left"
                      value={positions.valueLeft}
                      onChange={(valueLeft) => setPositions((prev) => ({ ...prev, valueLeft }))}
                    />
                  </div>
                </div>
                <div className="mt-4">
                  <Button variant="secondary" onClick={() => setPositions(DEFAULT_PREPRINTED_POSITIONS)}>
                    Reset to default
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {cards.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-12 text-center shadow-sm">
            <p className="text-gray-500">{isSelected ? "No cards to print." : "No wishes to print yet."}</p>
            <p className="mt-1 text-sm text-gray-400">
              {isSelected ? "The wish selection is empty." : "No wishes are assigned to you right now."}
            </p>
          </div>
        ) : isPreprinted ? (
          <PreprintedWishCardSheet cards={cards} positions={positions} hideWishes={hideWishes} />
        ) : (
          <WishCardSheet layout={layout}>
            {cards.map((card) => (
              <WishCardView key={card.key} card={card} showPurchase={showPurchase} hideWishes={hideWishes} />
            ))}
          </WishCardSheet>
        )}
      </main>

      {/* Post-print confirmation — opened by the afterprint listener, which
          fires when the print dialog closes for any print of the sheet (the
          Print button, Ctrl+P, or the browser print menu). */}
      <ConfirmDialog
        open={printConfirmOpen}
        title="Printed these cards?"
        description={`Mark the ${cards.length} card${cards.length > 1 ? "s" : ""} on this sheet as printed?`}
        confirmLabel="Mark printed"
        loadingLabel="Marking…"
        confirmVariant="primary"
        loading={markPrintedMut.isPending}
        onConfirm={() => markPrintedMut.mutate()}
        onCancel={() => setPrintConfirmOpen(false)}
      />

      {/* Clear the stamp for the whole sheet — shown only when at least one
          sheet wish is already marked printed. */}
      <ConfirmDialog
        open={unmarkConfirmOpen}
        title={`Mark ${markedCount} card${markedCount > 1 ? "s" : ""} unprinted?`}
        description="Those cards will no longer be marked as printed."
        confirmLabel="Mark unprinted"
        loadingLabel="Unmarking…"
        confirmVariant="danger"
        loading={unmarkPrintedMut.isPending}
        onConfirm={() => unmarkPrintedMut.mutate()}
        onCancel={() => setUnmarkConfirmOpen(false)}
      />

      {/* Batch print-mark failures (e.g. a wish deleted or unassigned after
          the sheet loaded) — without this the dialog would just sit open,
          silently */}
      <MutationErrors mutations={[markPrintedMut, unmarkPrintedMut]} />
    </div>
  );
}

/**
 * One numeric pt input for the fine-tune panel. Keeps a free-text draft so
 * the field can be cleared and re-typed (a bare `valueAsNumber` would snap
 * to 0 mid-edit); only valid finite numbers commit, and the draft re-syncs
 * when the value changes externally (the reset button). `inputLabel` gives
 * the input an accessible name that includes its slot context (the visible
 * "Left"/"Top" caption is shared by every row).
 */
function PositionInput({
  label,
  inputLabel,
  value,
  onChange,
}: {
  label: string;
  inputLabel: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <label className="flex items-center gap-1.5 text-sm text-gray-600">
      <span className="whitespace-nowrap">{label}</span>
      <input
        type="number"
        step="0.1"
        autoComplete="off"
        aria-label={inputLabel}
        value={draft}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          const n = Number(text);
          if (text.trim() !== "" && Number.isFinite(n)) onChange(n);
        }}
        className="w-20 rounded-md border border-gray-300 px-2 py-1 text-sm text-gray-700 focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
      />
      <span className="text-xs text-gray-400">pt</span>
    </label>
  );
}
