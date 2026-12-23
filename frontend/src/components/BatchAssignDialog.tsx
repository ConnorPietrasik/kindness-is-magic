import { type ChangeEvent, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { Spinner } from "./Spinner";

export interface BatchAssignOption {
  id: number;
  label: string;
}

interface BatchAssignDialogProps {
  open: boolean;
  /** Label on the assignee select ("Assign to", "Delivery Person", …). */
  label: string;
  /** Selection size — the heading reads "Assign 3 families". */
  count: number;
  /** Item nouns for the heading. */
  itemOne: string;
  itemMany: string;
  /** Candidates, offered after the clear option. */
  options: BatchAssignOption[];
  /** Candidates still loading — hold the select so a half-empty list can't be picked from. */
  optionsLoading?: boolean;
  /** Text of the clear option. */
  unassignLabel: string;
  /** Hands back the picked id — `0` is the backend's clear-FK sentinel. */
  onSubmit: (userId: number) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * BatchAssignDialog — give a whole selection one assignee in a single request.
 *
 * The clear option submits `0`, so the same dialog clears a selection as
 * easily as it assigns one; the heading and the button say which. What the
 * pick would overwrite is the caller's call to weigh — it receives the id and
 * decides whether to confirm first.
 */
export function BatchAssignDialog({
  open,
  label,
  count,
  itemOne,
  itemMany,
  options,
  optionsLoading = false,
  unassignLabel,
  onSubmit,
  onCancel,
  loading,
}: BatchAssignDialogProps) {
  const [picked, setPicked] = useState("");

  // Reset on open so a stale pick can't leak into a reopened dialog. Done
  // during render, not in an effect: committing the stale value first would
  // put the wrong assignee on screen — and one keystroke from being sent —
  // even if only momentarily.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPicked("");
  }

  useDialogEscape(open, onCancel);

  if (!open) return null;

  const verb = picked === "0" ? "Unassign" : "Assign";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          {verb}{" "}
          <strong>
            {count} {count > 1 ? itemMany : itemOne}
          </strong>
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(parseInt(picked, 10));
          }}
          className="space-y-3"
        >
          {optionsLoading ? (
            <div className="flex items-center gap-2 text-btn-start">
              <Spinner size="sm" />
              <span className="text-sm">Loading…</span>
            </div>
          ) : (
            <FormField
              label={label}
              as="select"
              fieldProps={{
                value: picked,
                onChange: (e: ChangeEvent<HTMLSelectElement>) => setPicked(e.target.value),
                required: true,
                autoComplete: "off",
              }}
            >
              <option value="">Select…</option>
              <option value="0">{unassignLabel}</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </FormField>
          )}

          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" loading={loading} disabled={picked === ""}>
              {loading ? `${verb}ing…` : verb}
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
