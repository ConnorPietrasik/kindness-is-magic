/**
 * ReferrerForm — shared form for creating/editing referrers.
 *
 * Used by AdminReferrers, AdminReferrerFamilies, and any page that needs
 * inline referrer creation or editing.
 */

import { useCallback, useEffect, useState } from "react";
import { FAMILY_LIMIT_ERROR, FAMILY_LIMIT_MAX, FAMILY_LIMIT_MIN, parseFamilyLimit, validatePhoneNumber } from "../lib/validators";
import type { ReferrerDetail, ReferrerPayload } from "../types";
import { Button } from "./Button";
import { Card } from "./Card";
import { DatePicker } from "./DatePicker";
import { FormField } from "./FormField";
import { PhoneInput } from "./PhoneInput";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The four fields this form edits. Written out rather than derived from `ReferrerPayload`
 * so detail-only fields (id, approval_status, …) can't leak in and `deleted_at` — which is
 * not a form field — isn't implied to be one.
 *
 * `family_limit` holds the raw field *text*: a controlled number input can't hold a
 * half-typed value, and
 * coercing on every keystroke snaps the field back the moment it's cleared. It's parsed to
 * a number on submit by `parseFamilyLimit`.
 */
interface ReferrerFormState {
  name?: string;
  phone_number?: string;
  family_limit: string;
  pickup_window?: string | null;
}

/** Pick the payload fields out of an `initial` detail so ReferrerDetail extras
 *  (id, approval_status, …) don't leak into form state. */
function formStateFrom(initial: Partial<ReferrerDetail>): ReferrerFormState {
  return {
    name: initial.name,
    phone_number: initial.phone_number,
    family_limit: initial.family_limit != null ? String(initial.family_limit) : "",
    pickup_window: initial.pickup_window,
  };
}

export interface ReferrerFormProps {
  /** Form title (rendered above the form). Omit for no title. */
  title?: string;
  /** Initial values */
  initial: Partial<ReferrerDetail>;
  /** Whether this is an edit (vs. create) */
  isEdit?: boolean;
  /** Submit handler — receives the form payload */
  onSubmit: (data: ReferrerPayload) => void;
  /** Cancel handler */
  onCancel: () => void;
  /** Whether the submit mutation is in-flight */
  loading?: boolean;
  /** Whether to render the Card wrapper. Set to false when already inside a Card. */
  wrapper?: boolean;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ReferrerForm({ title, initial, isEdit = false, onSubmit, onCancel, loading = false, wrapper = true }: ReferrerFormProps) {
  const [form, setForm] = useState<ReferrerFormState>(() => formStateFrom(initial));
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [limitError, setLimitError] = useState<string | null>(null);

  // Re-populate only when the *referrer* being edited changes, not on every new
  // `initial` object identity (background refetches of the same detail).
  const referrerId = initial?.id;
  const [loadedId, setLoadedId] = useState<number | undefined>(referrerId);
  useEffect(() => {
    if (referrerId === loadedId) return;
    setLoadedId(referrerId);
    setForm(formStateFrom(initial));
    // Field errors describe the referrer we just navigated away from — drop them
    // rather than leaving one sitting under a valid field.
    setPhoneError(null);
    setLimitError(null);
  }, [initial, referrerId, loadedId]);

  const update = <K extends keyof ReferrerFormState>(key: K, val: ReferrerFormState[K]) => setForm((p) => ({ ...p, [key]: val }));

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      // Validate every field, not just the first that fails, so fixing one can't leave
      // the other's stale error on screen.
      const phoneErr = validatePhoneNumber(form.phone_number || "");
      // The input's required/min/max make a browser block submission before this runs and
      // show its own message; this is the backstop that keeps "" (or a non-integer) out of
      // the payload when constraint validation is bypassed.
      const limit = parseFamilyLimit(form.family_limit);
      setPhoneError(phoneErr);
      setLimitError(limit === null ? FAMILY_LIMIT_ERROR : null);
      if (phoneErr !== null || limit === null) return;
      onSubmit({ ...form, family_limit: limit });
    },
    [form, onSubmit]
  );

  const content = (
    <>
      {title && <h3 className="mb-4 text-lg font-semibold text-violet-950">{title}</h3>}
      <form onSubmit={handleSubmit}>
        <div className="flex flex-col gap-4 sm:flex-row">
          <FormField
            label="Name"
            fieldProps={{
              value: form.name,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("name", e.target.value),
              required: true,
              maxLength: 60,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Family Limit"
            type="number"
            error={limitError}
            fieldProps={{
              value: form.family_limit,
              // Raw text — see ReferrerFormState. Empty stays empty so the field can be
              // cleared and re-typed instead of snapping back to a coerced number.
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                update("family_limit", e.target.value);
                setLimitError(null);
              },
              required: true,
              min: FAMILY_LIMIT_MIN,
              max: FAMILY_LIMIT_MAX,
              autoComplete: "off",
            }}
          />
          <PhoneInput
            value={form.phone_number ?? ""}
            onChange={(val) => {
              update("phone_number", val);
              setPhoneError(null);
            }}
            error={phoneError}
          />
        </div>

        <DatePicker label="Pickup Window" isOptional value={form.pickup_window} onChange={(val) => update("pickup_window", val)} />

        <div className="mt-4 flex gap-2">
          <Button type="submit" loading={loading}>
            {loading ? "Saving\u2026" : isEdit ? "Update" : "Create"}
          </Button>
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </>
  );

  if (wrapper) {
    return <Card className="mb-6 border border-gray-200">{content}</Card>;
  }
  return <>{content}</>;
}
