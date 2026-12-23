import { type ChangeEvent, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { DELIVERY_METHODS } from "../lib/constants";
import { deliveryMethodLabel } from "../lib/utils";
import type { DeliveryMethod } from "../types";
import { Button } from "./Button";
import { FormField } from "./FormField";

interface BatchDeliveryMethodDialogProps {
  open: boolean;
  /** Selection size — the heading reads "Set delivery method for 3 families". */
  count: number;
  /** Item nouns for the heading. */
  itemOne: string;
  itemMany: string;
  /** Hands back the picked method — `null` clears it on every selected family. */
  onSubmit: (method: DeliveryMethod | null) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * BatchDeliveryMethodDialog — give a whole selection one delivery method in a
 * single request. The clear option submits `null`, so the same dialog clears
 * a selection as easily as it sets one. What the pick would overwrite is the
 * caller's call to weigh — it receives the method and decides whether to
 * confirm first.
 */
export function BatchDeliveryMethodDialog({ open, count, itemOne, itemMany, onSubmit, onCancel, loading }: BatchDeliveryMethodDialogProps) {
  const [picked, setPicked] = useState("");

  // Reset on open so a stale pick can't leak into a reopened dialog. Done
  // during render, not in an effect: committing the stale value first would
  // put the wrong method on screen — and one keystroke from being sent —
  // even if only momentarily.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPicked("");
  }

  useDialogEscape(open, onCancel);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Set delivery method for{" "}
          <strong>
            {count} {count > 1 ? itemMany : itemOne}
          </strong>
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(picked === "none" ? null : (picked as DeliveryMethod));
          }}
          className="space-y-3"
        >
          <FormField
            label="Delivery Method"
            as="select"
            fieldProps={{
              value: picked,
              onChange: (e: ChangeEvent<HTMLSelectElement>) => setPicked(e.target.value),
              required: true,
              autoComplete: "off",
            }}
          >
            <option value="">Select…</option>
            <option value="none">No delivery method</option>
            {DELIVERY_METHODS.map((method) => (
              <option key={method} value={method}>
                {deliveryMethodLabel(method)}
              </option>
            ))}
          </FormField>

          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading} disabled={picked === ""}>
              {loading ? "Setting…" : "Set"}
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
