import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { DELIVERY_METHODS, DELIVERY_TIMES } from "../lib/constants";
import { ROUTES } from "../lib/routes";
import { deliveryMethodLabel, deliveryTimeLabel } from "../lib/utils";
import { validatePhoneNumber } from "../lib/validators";
import type { DeliveryMethod, DeliveryTime, FamilyDetail, FamilyPayload } from "../types/domain";
import { Button } from "./Button";
import { Card } from "./Card";
import { Checkbox } from "./Checkbox";
import { DatePicker } from "./DatePicker";
import { defaultFamilyForm, type FamilyFormState } from "./defaults";
import { FormField } from "./FormField";
import { OptionalLabel } from "./OptionalLabel";
import { PhoneInput } from "./PhoneInput";
import { Spinner } from "./Spinner";

interface FamilyFormProps {
  title: string;
  /** `FamilyFormState` is accepted too: its `delivery_method` also allows the select's empty (clear) value. */
  initial?: Partial<FamilyDetail> | FamilyFormState;
  isEdit?: boolean;
  referrerMap?: Record<number, string>;
  referrerOptionsLoading?: boolean;
  /** Map of delivery user id → display name (admin mode) */
  deliveryUserMap?: Record<number, string>;
  deliveryUsersLoading?: boolean;
  showOptionalFields?: boolean;
  /** When true, show the referrer notes field (admin mode) */
  showReferrerNotes?: boolean;
  /** When true, show the cash-only lock checkbox (admin mode) */
  showCashOnly?: boolean;
  /** When true, show the delivery method select (admin mode) */
  showDeliveryMethod?: boolean;
  /** When true, show the delivery date / time controls (admin mode) */
  showDeliverySchedule?: boolean;
  /** When true, show the handed-off datetime picker (admin mode) */
  showHandedOff?: boolean;
  onSubmit: (formData: FamilyPayload) => void;
  onCancel: () => void;
  loading?: boolean;
}

/**
 * FamilyForm — shared form for creating and editing families.
 *
 * Admin-only features (gated by props):
 * - `referrerMap` — shows a referrer selector on both create and edit.
 * - `deliveryUserMap` — shows a delivery person selector on edit.
 * - `showDeliveryMethod` — shows the delivery method select (create and edit).
 * - `showDeliverySchedule` — shows the delivery date / time controls (create and edit).
 * - `showHandedOff` — shows the handed-off datetime picker (create and edit).
 */
export function FamilyForm({
  title,
  initial,
  isEdit,
  referrerMap,
  referrerOptionsLoading,
  deliveryUserMap,
  deliveryUsersLoading,
  showOptionalFields = true,
  showReferrerNotes,
  showCashOnly,
  showDeliveryMethod,
  showDeliverySchedule,
  showHandedOff,
  onSubmit,
  onCancel,
  loading,
}: FamilyFormProps) {
  const [form, setForm] = useState<FamilyFormState>(() => ({ ...defaultFamilyForm, ...initial }));
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // Re-populate only when the *family* being edited changes, not on every new
  // `initial` object identity (background refetches of the same detail).
  const familyId = initial?.id;
  const [loadedId, setLoadedId] = useState<number | undefined>(familyId);
  useEffect(() => {
    if (familyId === loadedId) return;
    setLoadedId(familyId);
    setForm({ ...defaultFamilyForm, ...initial });
  }, [initial, familyId, loadedId]);

  const update = <K extends keyof FamilyFormState>(key: K, val: FamilyFormState[K]) => setForm((prev) => ({ ...prev, [key]: val }));

  // Referrer select options
  const referrerOptions = referrerMap ? Object.entries(referrerMap) : [];
  const hasReferrerMap = !!referrerMap;

  // Delivery user select options (edit only)
  const deliveryUserOptions = deliveryUserMap ? Object.entries(deliveryUserMap) : [];
  const hasDeliveryUserMap = !!deliveryUserMap;
  const showDeliveryPerson = hasDeliveryUserMap && !deliveryUsersLoading && deliveryUserOptions.length > 0 && isEdit;
  const hasDeliveryControls =
    showDeliveryPerson || (hasDeliveryUserMap && deliveryUsersLoading) || showDeliveryMethod || showDeliverySchedule || showHandedOff;

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const phoneErr = validatePhoneNumber(form.phone_number || "");
      if (phoneErr) {
        setPhoneError(phoneErr);
        return;
      }
      onSubmit(form as unknown as FamilyPayload);
    },
    [form, onSubmit]
  );

  return (
    <Card className="mb-6 border border-gray-200">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">{title}</h3>
      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Referrer select (create and edit when referrerMap is provided) */}
          {hasReferrerMap && referrerOptionsLoading && (
            <div className="flex items-center gap-2 text-btn-start">
              <Spinner size="sm" />
              <span className="text-sm">Loading referrers…</span>
            </div>
          )}
          {hasReferrerMap && !referrerOptionsLoading && referrerOptions.length > 0 && (
            <FormField
              label="Referrer"
              as="select"
              fieldProps={{
                value: isEdit ? String(form.referrer_id ?? 0) : String(form.referrer_id) || "",
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("referrer_id", parseInt(e.target.value, 10)),
                required: true,
              }}
            >
              {!isEdit && <option value="">Select referrer…</option>}
              {isEdit && <option value="0">Unassign referrer</option>}
              {referrerOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name} (ID {id})
                </option>
              ))}
            </FormField>
          )}

          <FormField
            label="Family Name"
            fieldProps={{
              value: form.family_name,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("family_name", e.target.value),
              required: true,
              maxLength: 40,
              autoComplete: "off",
            }}
          />

          <FormField
            label="Contact Name"
            fieldProps={{
              value: form.contact_name,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("contact_name", e.target.value),
              required: true,
              maxLength: 40,
              autoComplete: "off",
            }}
          />

          <PhoneInput
            className="max-w-xs"
            value={form.phone_number || ""}
            onChange={(val) => {
              update("phone_number", val);
              setPhoneError(null);
            }}
            error={phoneError}
          />

          <div className="sm:col-span-2">
            <FormField
              label="Family Wish"
              fieldProps={{
                value: form.family_wish,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("family_wish", e.target.value),
                required: true,
                maxLength: 100,
                autoComplete: "off",
              }}
            />
            <p className="mt-1 text-xs text-gray-400">
              A gift for the whole household (up to $100, fulfilled if funds are available).{" "}
              <Link to={ROUTES.WISH_LIST_GUIDE} className="text-btn-start hover:underline">
                See the wish list guide
              </Link>
            </p>
          </div>

          <div className="sm:col-span-2">
            <FormField
              label="Address"
              fieldProps={{
                value: form.address,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("address", e.target.value),
                required: true,
                maxLength: 200,
                autoComplete: "street-address",
              }}
            />
            <p className="mt-1 text-xs text-gray-400">If no address, write 'none'</p>
          </div>

          {showOptionalFields && (
            <div className="sm:col-span-2">
              <OptionalLabel text="Bio" />
              <FormField
                as="textarea"
                fieldProps={{
                  value: form.bio || "",
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("bio", e.target.value),
                  rows: 3,
                  autoComplete: "off",
                }}
              />
            </div>
          )}

          {/* Delivery — admin only. Up to 4 across at lg (the fifth wraps),
              2 across at sm, stacked below; the sub-grid spans the parent's two columns. */}
          {hasDeliveryControls && (
            <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-2 lg:grid-cols-4">
              {hasDeliveryUserMap && deliveryUsersLoading && (
                <div className="flex items-center gap-2 text-btn-start">
                  <Spinner size="sm" />
                  <span className="text-sm">Loading delivery users…</span>
                </div>
              )}
              {showDeliveryPerson && (
                <FormField
                  label="Delivery Person"
                  as="select"
                  fieldProps={{
                    value: String(form.delivery_user_id ?? 0),
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("delivery_user_id", parseInt(e.target.value, 10)),
                    required: false,
                    autoComplete: "off",
                  }}
                >
                  <option value="0">No delivery person assigned</option>
                  {deliveryUserOptions.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name} (ID {id})
                    </option>
                  ))}
                </FormField>
              )}
              {showDeliveryMethod && (
                <FormField
                  label="Delivery Method"
                  as="select"
                  fieldProps={{
                    value: form.delivery_method || "",
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("delivery_method", e.target.value as DeliveryMethod | ""),
                    required: false,
                    autoComplete: "off",
                  }}
                >
                  <option value="">No delivery method</option>
                  {DELIVERY_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {deliveryMethodLabel(method)}
                    </option>
                  ))}
                </FormField>
              )}
              {showDeliverySchedule && (
                <>
                  <FormField
                    label="Delivery Date"
                    type="date"
                    fieldProps={{
                      value: form.delivery_date || "",
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("delivery_date", e.target.value),
                      required: false,
                      autoComplete: "off",
                    }}
                  />
                  <FormField
                    label="Delivery Time"
                    as="select"
                    fieldProps={{
                      value: form.delivery_time || "",
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("delivery_time", e.target.value as DeliveryTime | ""),
                      required: false,
                      autoComplete: "off",
                    }}
                  >
                    <option value="">No delivery time</option>
                    {DELIVERY_TIMES.map((time) => (
                      <option key={time} value={time}>
                        {deliveryTimeLabel(time)}
                      </option>
                    ))}
                  </FormField>
                </>
              )}
              {showHandedOff && (
                <DatePicker label="Handed Off" isOptional value={form.handed_off_at || null} onChange={(v) => update("handed_off_at", v)} />
              )}
            </div>
          )}

          {/* Cash only — admin only */}
          {showCashOnly && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 sm:col-span-2">
              <label className="flex cursor-pointer items-center gap-3">
                <Checkbox
                  id="family-cash-only"
                  checked={form.cash_only === true}
                  onChange={(e) => setForm((prev) => ({ ...prev, cash_only: e.target.checked }))}
                />
                <span className="text-sm font-medium text-gray-900">Cash only</span>
              </label>
              <p className="mt-1 pl-7 text-xs text-gray-500">
                Lock this family to cash sponsorships — new gift sponsorships are blocked and the family shows as “(already shopping)” to
                donors.
              </p>
            </div>
          )}

          {/* Referrer Notes — admin only */}
          {showReferrerNotes && (
            <div className="sm:col-span-2">
              <OptionalLabel text="Referrer Notes" />
              <FormField
                as="textarea"
                fieldProps={{
                  value: form.referrer_notes || "",
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("referrer_notes", e.target.value),
                  rows: 3,
                  maxLength: 1000,
                  autoComplete: "off",
                }}
              />
              <p className="mt-1 text-xs text-gray-400">
                Internal notes visible only to referrers and admins. {form.referrer_notes?.length ?? 0}/1000
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          <Button type="submit" loading={loading}>
            {loading ? "Saving…" : isEdit ? "Update" : "Create"}
          </Button>
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
