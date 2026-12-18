/** Checkbox — the app's checkbox control. */
import type { InputHTMLAttributes } from "react";

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className">;

export function Checkbox({ ...rest }: CheckboxProps) {
  return (
    // A disabled control must gray out *including* its check mark, so the dimming
    // lives on the wrapper (which owns both the box and the mark) rather than on
    // the input — a checked-but-locked box still has to read as checked.
    <span className="relative inline-flex h-4 w-4 shrink-0 has-[:disabled]:opacity-50">
      <input
        type="checkbox"
        className="peer h-4 w-4 appearance-none rounded border border-gray-300 bg-white transition-colors checked:border-btn-start checked:bg-btn-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-btn-start/50 disabled:cursor-not-allowed"
        {...rest}
      />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 m-auto h-3.5 w-3.5 text-white opacity-0 transition-opacity peer-checked:opacity-100"
      >
        <path d="M20 6L9 17l-5-5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
