import { useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { Button } from "./Button";
import { DatePicker } from "./DatePicker";

interface BatchHandedOffDialogProps {
  open: boolean;
  /** Selection size — the heading reads "Mark 3 families handed off". */
  count: number;
  /** Item nouns for the heading. */
  itemOne: string;
  itemMany: string;
  /** Hands back the picked ISO datetime, or `null` from Clear to un-mark every selected family. */
  onSubmit: (handedOffAt: string | null) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * BatchHandedOffDialog — stamp one handed-off time on a whole selection in a
 * single request. Prefilled with now on open, so the common case is a single
 * confirm; the picker is there for backdating. What the pick would overwrite
 * is the caller's call to weigh — it receives the value and decides whether
 * to confirm first.
 */
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

export function BatchHandedOffDialog({ open, count, itemOne, itemMany, onSubmit, onCancel, loading }: BatchHandedOffDialogProps) {
  const [picked, setPicked] = useState(nowIso);

  // Reset on open so a stale pick can't leak into a reopened dialog. Done
  // during render, not in an effect: committing the stale value first would
  // put the wrong time on screen — and one keystroke from being sent —
  // even if only momentarily.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPicked(nowIso());
  }

  useDialogEscape(open, onCancel);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Mark{" "}
          <strong>
            {count} {count > 1 ? itemMany : itemOne}
          </strong>{" "}
          handed off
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
            <Button type="button" variant="secondary" className="flex-1" onClick={() => onSubmit(null)} disabled={loading}>
              Clear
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
