import { type ReactNode, useId, useState } from "react";

type AsElement = "input" | "select" | "textarea";

interface FormFieldProps {
  label?: string;
  /** Small gray qualifier rendered inside the label, e.g. "(optional)" or "(if clothing requested)".
   *   Part of the field's accessible name. Requires `label`. */
  labelSuffix?: ReactNode;
  htmlFor?: string;
  type?: string;
  as?: AsElement;
  error?: string | null;
  /** Inputs only: renders an eye toggle inside the field that switches a password input between hidden and visible. */
  reveal?: boolean;
  fieldProps?: Record<string, unknown>;
  className?: string;
  children?: ReactNode;
}

/**
 * FormField — label + input/select/textarea with consistent spacing.
 */
export function FormField({
  label,
  labelSuffix,
  htmlFor,
  type = "text",
  as = "input",
  error,
  reveal = false,
  fieldProps = {},
  className = "",
  children,
}: FormFieldProps) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  const Component = as;
  const [visible, setVisible] = useState(false);
  const { className: extraClass = "", ...restProps } = fieldProps as Record<string, unknown>;
  const baseInputClass =
    "w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-base outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500";
  // `:read-only` also matches every <select>, so grey read-only fields via a
  // plain class gated on the prop instead of a `read-only:` variant.
  const isReadOnly = restProps.readOnly === true;
  const toggleable = reveal && Component === "input";

  const field = (
    <Component
      id={id}
      type={Component === "input" ? (toggleable && visible ? "text" : type) : undefined}
      className={`${baseInputClass}${error ? " border-red-400 focus:border-red-400 focus:ring-red-400/20" : ""}${isReadOnly ? " bg-gray-100 text-gray-500" : ""}${extraClass ? ` ${extraClass}` : ""}${toggleable ? " pr-11" : ""}`}
      aria-invalid={error ? "true" : undefined}
      {...restProps}
    >
      {children}
    </Component>
  );

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-700">
          {label}
          {labelSuffix != null && <span className="font-normal text-gray-400"> {labelSuffix}</span>}
        </label>
      )}
      {toggleable ? (
        <div className="relative">
          {field}
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            className="absolute inset-y-0 right-0 flex items-center rounded-r-lg pr-3 text-gray-400 transition-colors hover:text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-btn-start/50"
          >
            {visible ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        </div>
      ) : (
        field
      )}
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** Eye icon shown while the password is hidden. */
function EyeIcon() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Eye-with-slash icon shown while the password is visible. */
function EyeOffIcon() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}
