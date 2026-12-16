import { type ChangeEvent, useEffect, useState } from "react";
import { nowDate } from "../lib/utils";
import type { WishBatchMarkPurchased } from "../types";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateField } from "./DateField";
import { FormField } from "./FormField";

interface BatchMarkPurchasedDialogProps {
  open: boolean;
  wishIds: number[];
  /**
   * How many of `wishIds` already carry a received date. The parent counts
   * them off the rows it already holds — the dialog can't see them. Drives
   * the confirm below: the empty picker clears those dates, and only a
   * batch that actually has any is worth stopping for.
   */
  receivedDateCount: number;
  onSubmit: (data: WishBatchMarkPurchased) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * Dialog for batch-marking selected wishes as purchased (e.g. things bought
 * at the same place).
 *
 * Field semantics (backend contract):
 * - purchased_at: defaults to today; empty input submits
 *   "", which clears the value (omitted/null means "today")
 * - purchased_where: empty input submits null, which clears the value
 * - received_at: "" is the backend sentinel for clearing (marking purchased
 *   resets the received date — use BatchMarkReceivedDialog to stamp one)
 * purchaser_note is not touched — notes are per-item (use the row's Edit form).
 *
 * That last one is the trap: the picker opens empty, so clearing is the
 * default path rather than something the user asked for. The submit
 * therefore confirms first when the batch has received dates to lose — the
 * same gate BatchMarkReceivedDialog puts in front of an explicit un-mark.
 */
export function BatchMarkPurchasedDialog({ open, wishIds, receivedDateCount, onSubmit, onCancel, loading }: BatchMarkPurchasedDialogProps) {
  const [purchasedAt, setPurchasedAt] = useState("");
  const [purchasedWhere, setPurchasedWhere] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (open) {
      setPurchasedAt(nowDate());
      setPurchasedWhere("");
      setReceivedAt("");
      setConfirming(false);
    }
  }, [open]);

  // An empty picker is the clear sentinel. Destructive only when something
  // is there to clear — hence the count from the parent.
  const clearingReceived = receivedAt === "" && receivedDateCount > 0;

  const submitMark = () => {
    onSubmit({
      wish_ids: wishIds,
      // Empty input → "" (clears); a value overwrites
      purchased_at: purchasedAt || "",
      // Empty input → null (clears); otherwise overwrites
      purchased_where: purchasedWhere || null,
      // "" is the backend sentinel for clearing
      received_at: receivedAt,
    });
  };

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
        <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
          <p className="mb-4 text-sm font-semibold text-gray-700">
            Mark{" "}
            <strong>
              {wishIds.length} wish{wishIds.length > 1 ? "es" : ""}
            </strong>{" "}
            as purchased
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // Clearing received dates is destructive — gate it behind a
              // confirm; entering a date overwrites and goes straight through.
              if (clearingReceived) {
                setConfirming(true);
                return;
              }
              submitMark();
            }}
            className="space-y-3"
          >
            <DateField label="Purchased" value={purchasedAt} onChange={setPurchasedAt} />

            <FormField
              label="Purchased Where"
              fieldProps={{
                value: purchasedWhere,
                onChange: (e: ChangeEvent<HTMLInputElement>) => setPurchasedWhere(e.target.value),
                maxLength: 200,
                autoComplete: "off",
              }}
            />

            <div>
              <DateField label="Received At" isOptional value={receivedAt} onChange={setReceivedAt} />
              {clearingReceived && (
                <p className="mt-1 text-xs text-gray-500">
                  Left empty, this clears the received date off{" "}
                  {receivedDateCount === wishIds.length ? wishIds.length : `${receivedDateCount} of the ${wishIds.length}`} selected wish
                  {wishIds.length > 1 ? "es" : ""}.
                </p>
              )}
            </div>

            <div className="flex gap-3 pt-1">
              <Button type="submit" className="flex-1" loading={loading}>
                {loading ? "Marking…" : "Mark purchased"}
              </Button>
              <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </form>
        </div>
      </div>

      {/* Received-date-clearing confirmation — the empty picker wipes those dates */}
      <ConfirmDialog
        open={confirming}
        title={`Mark ${wishIds.length} wish${wishIds.length > 1 ? "es" : ""} as purchased?`}
        description={`${receivedDateCount} of them already have a received date, and marking them purchased clears it.`}
        confirmLabel="Yes, mark purchased"
        onConfirm={() => {
          setConfirming(false);
          submitMark();
        }}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
