import { filterControlClasses } from "../lib/utils";

interface FilterInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  /** Sizing classes, e.g. "flex-1" or "w-24". */
  className?: string;
  /** Tighter horizontal padding (px-2 instead of px-3) for narrow width classes like "w-16". */
  compact?: boolean;
  type?: "text" | "number";
  /** Only used when type is "number". */
  min?: number;
}

/**
 * Search / min-max input for a persisted list view's filters (the view state
 * that ClearViewButton resets). Tints violet while it holds a value, so an
 * active filter is visible without hunting the controls down.
 */
export function FilterInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = "",
  compact = false,
  type = "text",
  min,
}: FilterInputProps) {
  return (
    <input
      type={type}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      min={type === "number" ? min : undefined}
      autoComplete="off"
      className={`${className} rounded-lg border ${compact ? "px-2" : "px-3"} py-2 text-sm outline-none transition-colors focus:ring-2 ${
        type === "number" ? "no-spin " : ""
      }${filterControlClasses(value !== "")}`}
    />
  );
}
