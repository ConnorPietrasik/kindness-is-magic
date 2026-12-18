/** Radio — the app's radio control, CSS-drawn like Checkbox so the checked dot
 * picks up brand colors the native control can't. */
import type { InputHTMLAttributes } from "react";

type RadioProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className">;

export function Radio({ ...rest }: RadioProps) {
  return (
    <span className="relative inline-flex h-4 w-4 shrink-0 has-[:disabled]:opacity-50">
      <input
        type="radio"
        className="peer h-4 w-4 appearance-none rounded-full border border-gray-300 bg-white transition-colors checked:border-btn-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-btn-start/50 disabled:cursor-not-allowed"
        {...rest}
      />
      <span className="pointer-events-none absolute inset-0 m-auto h-2 w-2 rounded-full bg-btn-start opacity-0 transition-opacity peer-checked:opacity-100" />
    </span>
  );
}
