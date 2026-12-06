import type { ChangeEvent } from "react";
import { FormField } from "./FormField";
import { OptionalLabel } from "./OptionalLabel";

interface DateFieldProps {
  /** ISO 8601 date ("YYYY-MM-DD"), or null/undefined for empty. */
  value: string | null | undefined;
  /** Called with "YYYY-MM-DD" on change, or empty string when cleared. */
  onChange: (value: string) => void;
  /** Field label. */
  label?: string;
  /** Whether the field is optional (adds "(optional)" suffix to label). */
  isOptional?: boolean;
  /** Validation error message. */
  error?: string | null;
  /** Whether the picker is disabled. */
  disabled?: boolean;
}

/**
 * DateField — date-only `<input type="date">` wrapper for pure-date fields
 * (no time-of-day).
 *
 * The value round-trips as a bare "YYYY-MM-DD" string with no timezone
 * conversion — use DatePicker for datetime fields that store UTC instants.
 */
export function DateField({ value, onChange, label, isOptional = false, error, disabled }: DateFieldProps) {
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.value);
  };

  return (
    <div>
      {label && isOptional && <OptionalLabel text={label} />}
      <FormField
        type="date"
        label={label && !isOptional ? label : undefined}
        fieldProps={{
          value: value ?? "",
          onChange: handleChange,
          disabled,
          autoComplete: "off",
        }}
        error={error}
      />
    </div>
  );
}
