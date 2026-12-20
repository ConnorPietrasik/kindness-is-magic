import { useCallback, useEffect, useMemo, useState } from "react";
import type { PersonDetail, PersonPayload, PersonRole, WishCreate, WishSummary } from "../types/domain";
import { PERSON_ROLES, personRoleLabel, WISH_TYPE } from "../types/domain";
import { Button } from "./Button";
import { Card } from "./Card";
import { defaultPersonForm } from "./defaults";
import { FormField } from "./FormField";
import { OptionalLabel } from "./OptionalLabel";
import { Spinner } from "./Spinner";

interface PersonFormProps {
  title: string;
  /** Initial data — a server person on edit, or the default form state on create
   *   (where role may be the unselected ""). */
  initial?: Omit<Partial<PersonDetail>, "role"> & { role?: PersonRole | "" };
  isEdit?: boolean;
  familyMap?: Record<number, string>;
  familyOptionsLoading?: boolean;
  onSubmit: (formData: PersonPayload) => void;
  onCancel: () => void;
  loading?: boolean;
}

/** Internal form state shape — flat fields that map to wishes on submit. */
interface FormState {
  given_name: string;
  age: number | "";
  role: PersonRole | "";
  wish_description: string;
  wish_size: string;
  wish_color: string;
  fun_wish_description: string;
  note: string;
  /** Raw field text; `""` means no family chosen yet. */
  family_id: string;
}

/** Map existing wishes into the flat form fields. */
function wishesToFormFields(
  wishes: WishSummary[]
): Pick<FormState, "wish_description" | "wish_size" | "wish_color" | "fun_wish_description"> {
  const result: Partial<FormState> = {};
  for (const wish of wishes) {
    if (wish.type === "adult" || wish.type === "practical") {
      result.wish_description = wish.description;
      result.wish_size = wish.size ?? "";
      result.wish_color = wish.color ?? "";
    } else if (wish.type === "fun") {
      result.fun_wish_description = wish.description;
    }
  }
  return result as Pick<FormState, "wish_description" | "wish_size" | "wish_color" | "fun_wish_description">;
}

/** Normalize user-entered size: empty string, "0", '"0"', or "N/A" → null (not applicable). */
function normalizeSize(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "0" || trimmed === '"0"' || trimmed === "'0'" || trimmed.toUpperCase() === "N/A") return null;
  return value;
}

/** Normalize user-entered color: empty string, "0", '"0"', or "N/A" → null (not applicable). */
function normalizeColor(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "0" || trimmed === '"0"' || trimmed === "'0'" || trimmed.toUpperCase() === "N/A") return null;
  return value;
}

/** Build the wishes array from form fields based on age. */
function buildWishes(form: Omit<FormState, "age"> & { age: number }): WishCreate[] {
  if (form.age >= 18) {
    return [
      {
        type: WISH_TYPE.adult,
        description: form.wish_description,
        size: normalizeSize(form.wish_size),
        color: normalizeColor(form.wish_color),
      },
    ];
  }
  return [
    {
      type: WISH_TYPE.practical,
      description: form.wish_description,
      size: normalizeSize(form.wish_size),
      color: normalizeColor(form.wish_color),
    },
    {
      type: WISH_TYPE.fun,
      description: form.fun_wish_description,
      size: null,
      color: null,
    },
  ];
}

/** Build the flat form state from an `initial` payload (server person or defaults). */
function formStateFromInitial(initial: PersonFormProps["initial"]): FormState {
  const base: FormState = {
    ...defaultPersonForm,
    given_name: initial?.given_name ?? "",
    age: initial?.age !== undefined ? initial.age : "",
    role: initial?.role ?? "",
    note: initial?.note ?? "",
    family_id: initial?.family_id != null ? String(initial.family_id) : "",
  };
  // If editing, populate wish fields from existing wishes
  if (initial?.wishes && initial.wishes.length > 0) {
    return { ...base, ...wishesToFormFields(initial.wishes) };
  }
  return base;
}

/**
 * PersonForm — shared form for creating and editing people.
 *
 * Age-based conditional wish rendering:
 * - age >= 18: single "Wish" textarea + "Size" input
 * - age < 18: "Practical Wish" textarea + "Size" input, "Fun Wish" textarea
 *
 * Admin-only features (gated by props):
 * - `familyMap` — shows a family selector on create.
 */
export function PersonForm({ title, initial, isEdit, familyMap, familyOptionsLoading, onSubmit, onCancel, loading }: PersonFormProps) {
  const [form, setForm] = useState<FormState>(() => formStateFromInitial(initial));
  const [familyError, setFamilyError] = useState<string | null>(null);

  // Re-populate only when the *person* being edited changes — not on every new
  // `initial` object identity, which happens on background refetches of the same
  // detail and would silently wipe the user's in-progress input.
  const personId = initial?.id;
  const [loadedId, setLoadedId] = useState<number | undefined>(personId);
  useEffect(() => {
    if (personId === loadedId) return;
    setLoadedId(personId);
    setForm(formStateFromInitial(initial));
    // The error describes the person we just navigated away from.
    setFamilyError(null);
  }, [initial, personId, loadedId]);

  const update = <K extends keyof FormState>(key: K, val: FormState[K]) => setForm((prev) => ({ ...prev, [key]: val }));

  const ageValue = form.age === "" ? 0 : form.age;
  const hasEnteredAge = form.age !== "";
  const isAdult = hasEnteredAge && ageValue >= 18;

  // Only shown on admin create when familyMap is provided
  const familyOptions = familyMap ? Object.entries(familyMap) : [];
  const showFamilyArea = !isEdit && !!familyMap;
  const showFamilySelect = showFamilyArea && !familyOptionsLoading && familyOptions.length > 0;
  const showFamilyIdInput = showFamilyArea && !familyOptionsLoading && familyOptions.length === 0;
  // A family field is on screen, so the admin has to pick one before the form can submit.
  const familyFieldVisible = showFamilySelect || showFamilyIdInput;

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      // Families are still loading — the field the admin must fill isn't on screen yet.
      if (showFamilyArea && familyOptionsLoading) return;
      // `family_id` is required to create a person (backend `PersonCreate`), so a blank field
      // has to surface an error — dropping it from the payload just trades that for an opaque
      // 422. Skipped in edit mode, where the field isn't rendered and the family is fixed.
      const familyId = form.family_id === "" ? null : Number(form.family_id);
      if (familyFieldVisible) {
        if (familyId === null) {
          setFamilyError(showFamilySelect ? "Family is required" : "Family ID is required");
          return;
        }
        if (!Number.isInteger(familyId) || familyId < 1) {
          setFamilyError("Family ID must be a whole number");
          return;
        }
      }
      setFamilyError(null);
      const ageNum = form.age === "" ? 0 : form.age;
      const wishes = buildWishes({ ...form, age: ageNum });
      const payload: PersonPayload = {
        given_name: form.given_name,
        age: ageNum,
        role: form.role || undefined,
        note: form.note || null,
        wishes,
        ...(familyId !== null && familyId > 0 ? { family_id: familyId } : {}),
      };
      onSubmit(payload);
    },
    [form, onSubmit, familyFieldVisible, showFamilySelect, showFamilyArea, familyOptionsLoading]
  );

  // Memoize label text for the primary wish field
  const primaryWishLabel = useMemo(() => (isAdult ? "Wish" : "Practical Wish"), [isAdult]);

  return (
    <Card className="mb-6 border border-gray-200">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">{title}</h3>
      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Family select (admin create only) */}
          {showFamilyArea && familyOptionsLoading && (
            <div className="flex items-center gap-2 text-btn-start">
              <Spinner size="sm" />
              <span className="text-sm">Loading families…</span>
            </div>
          )}
          {showFamilySelect && (
            <FormField
              label="Family"
              as="select"
              error={familyError}
              fieldProps={{
                value: form.family_id,
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                  update("family_id", e.target.value);
                  setFamilyError(null);
                },
                required: true,
              }}
            >
              <option value="">Select family…</option>
              {familyOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name} (ID {id})
                </option>
              ))}
            </FormField>
          )}

          {showFamilyIdInput && (
            <FormField
              label="Family ID"
              type="number"
              className="max-w-[10rem]"
              error={familyError}
              fieldProps={{
                value: form.family_id,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                  update("family_id", e.target.value);
                  setFamilyError(null);
                },
                required: true,
                min: 1,
                autoComplete: "off",
              }}
            />
          )}

          <FormField
            label="Given Name"
            fieldProps={{
              value: form.given_name,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("given_name", e.target.value),
              required: true,
              maxLength: 40,
              autoComplete: "off",
            }}
          />
          <FormField
            label="Age"
            type="number"
            className="max-w-[10rem]"
            fieldProps={{
              value: form.age,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                update("age", e.target.value === "" ? "" : parseInt(e.target.value, 10)),
              placeholder: "e.g. 8 or 25",
              required: true,
              min: 0,
              max: 200,
              autoComplete: "off",
            }}
          />

          <div>
            <FormField
              label="Role"
              as="select"
              fieldProps={{
                value: form.role,
                onChange: (e: React.ChangeEvent<HTMLSelectElement>) => update("role", e.target.value as PersonRole | ""),
                required: true,
              }}
            >
              <option value="">Select role…</option>
              {PERSON_ROLES.map((role) => (
                <option key={role} value={role}>
                  {personRoleLabel(role)}
                </option>
              ))}
            </FormField>
            <p className="mt-1 text-xs text-gray-400">To help with choosing gifts; choose whichever is closest</p>
          </div>

          {/* Wish fields — hidden until age is entered */}
          {hasEnteredAge ? (
            <>
              {/* Primary wish (adult wish or practical wish) + size */}
              <FormField
                label={primaryWishLabel}
                as="textarea"
                className="sm:col-span-2"
                fieldProps={{
                  value: form.wish_description,
                  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("wish_description", e.target.value),
                  required: true,
                  maxLength: 100,
                  rows: 2,
                  autoComplete: "off",
                }}
              />

              <div className="flex flex-col gap-4 sm:col-span-2 sm:flex-row">
                <FormField
                  label="Size"
                  labelSuffix="(if clothing requested)"
                  className="max-w-xs"
                  fieldProps={{
                    value: form.wish_size,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("wish_size", e.target.value),
                    /* Required on create (families must consciously mark "0" when N/A),
                     optional on update — the N/A decision was already made. */
                    required: !isEdit,
                    maxLength: 20,
                    placeholder: 'e.g. "Toddler 3T", "Girls M", "Mens M", "8", or "0" if it does not apply',
                    autoComplete: "off",
                  }}
                />

                <FormField
                  label="Color"
                  className="max-w-xs"
                  fieldProps={{
                    value: form.wish_color,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => update("wish_color", e.target.value),
                    /* Required on create, optional on update — same convention as Size. */
                    required: !isEdit,
                    maxLength: 20,
                    placeholder: 'e.g. "Blue", or "0" if it does not apply',
                    autoComplete: "off",
                  }}
                />
              </div>

              {/* Fun wish — children only */}
              {!isAdult && (
                <FormField
                  label="Fun Wish"
                  as="textarea"
                  className="sm:col-span-2"
                  fieldProps={{
                    value: form.fun_wish_description,
                    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("fun_wish_description", e.target.value),
                    required: true,
                    maxLength: 100,
                    rows: 2,
                    autoComplete: "off",
                  }}
                />
              )}
            </>
          ) : (
            <p className="text-sm text-gray-500 sm:col-span-2">Enter the person's age above to see wish fields.</p>
          )}

          <div className="sm:col-span-2">
            <OptionalLabel text="Note" />
            <FormField
              as="textarea"
              fieldProps={{
                value: form.note || "",
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => update("note", e.target.value),
                maxLength: 400,
                rows: 2,
                autoComplete: "off",
              }}
            />
          </div>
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
