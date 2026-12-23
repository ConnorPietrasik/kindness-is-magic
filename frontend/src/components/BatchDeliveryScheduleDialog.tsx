import { type ChangeEvent, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { DELIVERY_TIMES } from "../lib/constants";
import { deliveryTimeLabel } from "../lib/utils";
import type { DeliveryTime } from "../types";
import { Button } from "./Button";
import { FormField } from "./FormField";

export interface BatchDeliverySchedule {
  /** `null` clears the date on every selected family. */
  delivery_date: string | null;
  /** `null` clears the time on every selected family. */
  delivery_time: DeliveryTime | null;
}

interface BatchDeliveryScheduleDialogProps {
  open: boolean;
  /** Selection size — the heading reads "Set delivery schedule for 3 families". */
  count: number;
  /** Item nouns for the heading. */
  itemOne: string;
  itemMany: string;
  /** Hands back the picked schedule — a blank date / "No delivery time" clears that field on every selected family. */
  onSubmit: (schedule: BatchDeliverySchedule) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * BatchDeliveryScheduleDialog — give a whole selection one delivery schedule in a
 * single request. The date is optional (blank clears it) and the time has a
 * "No delivery time" clear option, so the same dialog sets a schedule as
 * easily as it takes one off. What the pick would overwrite is the caller's
 * call to weigh — it receives the schedule and decides whether to confirm
 * first.
 */
export function BatchDeliveryScheduleDialog({
  open,
  count,
  itemOne,
  itemMany,
  onSubmit,
  onCancel,
  loading,
}: BatchDeliveryScheduleDialogProps) {
  const [pickedDate, setPickedDate] = useState("");
  const [pickedTime, setPickedTime] = useState("");

  // Reset on open so a stale pick can't leak into a reopened dialog. Done
  // during render, not in an effect: committing the stale value first would
  // put the wrong schedule on screen — and one keystroke from being sent —
  // even if only momentarily.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPickedDate("");
      setPickedTime("");
    }
  }

  useDialogEscape(open, onCancel);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Set delivery schedule for{" "}
          <strong>
            {count} {count > 1 ? itemMany : itemOne}
          </strong>
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({
              delivery_date: pickedDate === "" ? null : pickedDate,
              delivery_time: pickedTime === "none" ? null : (pickedTime as DeliveryTime),
            });
          }}
          className="space-y-3"
        >
          <FormField
            label="Delivery Date"
            type="date"
            fieldProps={{
              value: pickedDate,
              onChange: (e: ChangeEvent<HTMLInputElement>) => setPickedDate(e.target.value),
              required: false,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Delivery Time"
            as="select"
            fieldProps={{
              value: pickedTime,
              onChange: (e: ChangeEvent<HTMLSelectElement>) => setPickedTime(e.target.value),
              required: true,
              autoComplete: "off",
            }}
          >
            <option value="">Select…</option>
            <option value="none">No delivery time</option>
            {DELIVERY_TIMES.map((time) => (
              <option key={time} value={time}>
                {deliveryTimeLabel(time)}
              </option>
            ))}
          </FormField>

          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading} disabled={pickedTime === ""}>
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
