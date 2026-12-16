import { useEffect, useState } from "react";
import { nowDate } from "../lib/utils";
import type { WishBatchReceivedMark } from "../types";
import { Button } from "./Button";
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
 */
export function BatchMarkReceivedDialog({ open, wishIds, onSubmit, onCancel, loading }: BatchMarkReceivedDialogProps) {
  const [receivedAt, setReceivedAt] = useState("");

  // Reset on open so a stale value can't leak into a reopened dialog
  useEffect(() => {
    if (open) setReceivedAt(nowDate());
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Mark{" "}
          <strong>
            {wishIds.length} wish{wishIds.length > 1 ? "es" : ""}
          </strong>{" "}
          as received
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({
              wish_ids: wishIds,
              received_at: receivedAt,
            });
          }}
          className="space-y-3"
        >
          <DateField label="Received At" value={receivedAt} onChange={setReceivedAt} />

          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading}>
              {loading ? "Marking…" : "Mark received"}
            </Button>
            <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
