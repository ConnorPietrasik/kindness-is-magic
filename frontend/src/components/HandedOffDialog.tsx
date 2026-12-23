import { useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { Button } from "./Button";
import { DatePicker } from "./DatePicker";

interface HandedOffDialogProps {
  open: boolean;
  /** Family name for the heading. */
  familyName: string;
  /** Prefill: the current hand-off value, or now when unset. */
  initialValue: string;
  /** Hands back the picked ISO datetime. */
  onSubmit: (handedOffAt: string) => void;
  /**
   * Clear the hand-off. Provided only when the family already has a
   * hand-off time — then a Clear button is shown and the heading reads
   * "Change" instead of "Mark".
   */
  onClear?: () => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * HandedOffDialog — stamp, change, or clear a family's handed-off time.
 * Prefilled with the current time when unset, so the common case is a
 * single confirm; the picker is there for backdating.
 */
export function HandedOffDialog({ open, familyName, initialValue, onSubmit, onClear, onCancel, loading }: HandedOffDialogProps) {
  const [picked, setPicked] = useState(initialValue);

  // Reset on open so a stale pick can't leak into a reopened dialog.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPicked(initialValue);
  }

  useDialogEscape(open, onCancel);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          {onClear ? (
            <>
              Change <strong>{familyName}</strong>&apos;s handed-off time
            </>
          ) : (
            <>
              Mark <strong>{familyName}</strong> as handed off
            </>
          )}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (picked) onSubmit(picked);
          }}
          className="space-y-3"
        >
          <DatePicker label="Handed Off" value={picked || null} onChange={setPicked} />
          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading} disabled={!picked}>
              {loading ? "Saving…" : "Save"}
            </Button>
            {onClear && (
              <Button type="button" variant="secondary" className="flex-1" onClick={onClear} disabled={loading}>
                Clear
              </Button>
            )}
            <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
