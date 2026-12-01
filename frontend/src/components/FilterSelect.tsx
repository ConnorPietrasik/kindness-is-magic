import { filterControlClasses } from "../lib/utils";
import type { FilterSelectOption } from "../types";

interface FilterSelectProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  /** The first option is the default ("All") — while it is selected the control is neutral. */
  options: FilterSelectOption<T>[];
  ariaLabel: string;
  /** Sizing classes, e.g. "w-24". */
  className?: string;
  /**
   * Tint while non-default (the default). Pass false for controls that are
   * part of the saved view but not true filters (e.g. sort) — a violet tint
   * there would suggest data is being hidden out.
   */
  tint?: boolean;
}

/**
 * Select for a persisted list view's filter (the view state that
 * ClearViewButton resets). Tints violet while the selection differs from the
 * default (first) option, so active filters stand out at a glance.
 */
export function FilterSelect<T extends string>({ value, onChange, options, ariaLabel, className = "", tint = true }: FilterSelectProps<T>) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={`${className} rounded-lg border px-3 py-2 text-sm outline-none transition-colors focus:ring-2 ${filterControlClasses(
        tint && value !== (options[0]?.value ?? "")
      )}`}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
