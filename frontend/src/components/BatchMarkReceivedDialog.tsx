import { useState } from "react";
import { nowDate } from "../lib/utils";
import type { WishBatchReceivedMark } from "../types";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateField } from "./DateField";

interface BatchMarkReceivedDialogProps {
  open: boolean;
  wishIds: number[];
  onSubmit: (data: WishBatchReceivedMark) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * Dialog for batch-marking selected wishes as received — the gifts have
 * arrived, and the bulk bar's Mark received button collects them in one go.
 *
 * Nothing else is touched — the purchase date and location survive, since a
 * gift can arrive without a recorded purchase.
 *
 * Clear empties the picker, which flips the dialog into its inverse: an empty
 * picker submits "" — the backend's sentinel for clearing the date — so the
 * title and submit button read Unmark, submitting confirms first (the same
 * gate every other destructive un-mark uses), and the batch loses its
 * received dates.
 * The picker opens pre-filled with today and a date input has no dependable
 * clear affordance of its own, so clearing earns its own button and the hint
 * under the title spells out the flip before anyone reaches for it.
 */
export function BatchMarkReceivedDialog({ open, wishIds, onSubmit, onCancel, loading }: BatchMarkReceivedDialogProps) {
  const [receivedAt, setReceivedAt] = useState(nowDate);
  const [confirmingClear, setConfirmingClear] = useState(false);

  // Reset on open so a stale value can't leak into a reopened dialog. Done
  // during render, not in an effect: an empty receivedAt reads as clearing,
  // so committing first and fixing up after would let the destructive Unmark
  // form (red submit, flipped title) reach the screen — a red flicker on
  // open — even if only momentarily.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReceivedAt(nowDate());
      setConfirmingClear(false);
    }
  }

  // An empty picker means clearing, not stamping — everything user-facing
  // reads off this one flag. Un-marking is destructive, so it also swaps the
  // submit button to the danger variant: the copy says what happens, the red
  // says how much to think about it.
  const clearing = receivedAt === "";

  const submitLabel = clearing ? "Unmark" : "Mark received";
  const loadingLabel = clearing ? "Unmarking…" : "Marking…";

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
        <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
          <p className="mb-1 text-sm font-semibold text-gray-700">
            {clearing ? "Unmark" : "Mark"}{" "}
            <strong>
              {wishIds.length} wish{wishIds.length > 1 ? "es" : ""}
            </strong>{" "}
            as received
          </p>
          <p className="mb-4 text-xs text-gray-500">Emptying the date unmarks instead of marking.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // Clearing is destructive — gate it behind a confirm like every
              // other un-mark; marking straight through is non-destructive.
              if (clearing) {
                setConfirmingClear(true);
                return;
              }
              onSubmit({
                wish_ids: wishIds,
                received_at: receivedAt,
              });
            }}
            className="space-y-3"
          >
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <DateField label="Received At" value={receivedAt} onChange={setReceivedAt} />
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setReceivedAt("")}
                disabled={clearing || loading}
                title="Empty the picker to clear the received date off these wishes"
              >
                Clear
              </Button>
            </div>

            <div className="flex gap-3 pt-1">
              <Button type="submit" variant={clearing ? "danger" : "primary"} className="flex-1" loading={loading}>
                {loading ? loadingLabel : submitLabel}
              </Button>
              <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </form>
        </div>
      </div>

      {/* Unmark-received confirmation — destructive (clears the received dates) */}
      <ConfirmDialog
        open={confirmingClear}
        title={`Unmark ${wishIds.length} wish${wishIds.length > 1 ? "es" : ""} as received?`}
        description="The received date will be cleared. The purchase details are kept."
        confirmLabel="Yes, unmark"
        onConfirm={() => {
          setConfirmingClear(false);
          onSubmit({ wish_ids: wishIds, received_at: "" });
        }}
        onCancel={() => setConfirmingClear(false)}
      />
    </>
  );
}
