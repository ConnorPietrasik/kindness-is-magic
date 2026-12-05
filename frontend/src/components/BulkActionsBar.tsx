/**
 * BulkActionsBar — the strip above a list page's table for its bulk buttons.
 * Buttons stay rendered (disabled) at 0 selected so the strip doesn't jump.
 */

import type { ReactNode } from "react";
import { Button } from "./Button";

interface BulkActionsBarProps {
  count: number;
  /** Bulk buttons (keep the "(n)" count in each label). */
  children: ReactNode;
  /** Omit to hide "Clear selection". */
  onClear?: () => void;
  className?: string;
}

export function BulkActionsBar({ count, children, onClear, className = "" }: BulkActionsBarProps) {
  return (
    <div
      className={`mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 shadow-sm transition-colors ${
        count > 0 ? "border-violet-300 bg-violet-50" : "border-gray-200 bg-white"
      } ${className}`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Bulk actions</span>
      <span className={`text-sm font-semibold ${count > 0 ? "text-violet-900" : "text-gray-400"}`}>
        {count > 0 ? `${count} selected` : "Nothing selected"}
      </span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {onClear != null && (
        <Button variant="secondary" size="sm" className="ml-auto px-3 py-1.5 text-xs" onClick={onClear} disabled={count === 0}>
          Clear selection
        </Button>
      )}
    </div>
  );
}
