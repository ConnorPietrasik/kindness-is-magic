/**
 * TableToolbar — the filter row above an admin table. Page-level actions stay
 * in the page header; bulk buttons belong in `BulkActionsBar`.
 */

import type { ReactNode } from "react";
import { Button } from "./Button";
import { ClearViewButton } from "./ClearViewButton";
import { ColumnToggle } from "./ColumnToggle";

interface TableToolbarProps {
  children?: ReactNode;
  /** Right-aligned view-controls cluster. */
  actions?: ReactNode;
  /**
   * "Clear filters" escape hatch for the persisted list view, rendered in its
   * own right-aligned row above the filter row. It must not live inside
   * `actions`: that cluster is a single flex item in a wrapping row, so a
   * button joining it would knock the whole cluster onto a second row the
   * moment the view turns non-default. The row above only renders while the
   * view is non-default, so the default state reserves nothing.
   */
  clearView?: { isNonDefault: boolean; onClear: () => void };
  className?: string;
}

export function TableToolbar({ children, actions, clearView, className = "" }: TableToolbarProps) {
  return (
    <div className={`mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm ${className}`}>
      {clearView?.isNonDefault && (
        <div className="mb-3 flex justify-end">
          <ClearViewButton isNonDefault onClear={clearView.onClear} />
        </div>
      )}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {children}
        {/* `justify-end` keeps wrapped lines flush right. The cluster is the row's
            last flex item, so once its controls wrap onto a second line they would
            otherwise start at the cluster's left edge — which on a phone puts the
            "Table settings" trigger near the middle of the screen, and its
            right-anchored popover hangs off the viewport's left edge (leftward
            overflow is unreachable, not scrollable). Every control here is
            right-aligned by design, wrapped or not. */}
        {actions != null && <div className="ml-auto flex flex-wrap items-center justify-end gap-2 self-end">{actions}</div>}
      </div>
    </div>
  );
}

interface FilterFieldProps {
  /** Visible caption — say the same thing as the control's aria-label. */
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}

export function FilterField({ label, hint, children, className = "" }: FilterFieldProps) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        {label}
        {hint && <span className="ml-1 font-normal normal-case tracking-normal text-gray-400">({hint})</span>}
      </span>
      {children}
    </div>
  );
}

interface FilterGroupProps {
  /** Caption when the group stands alone; omit it inside a `FilterField`. */
  label?: string;
  children: ReactNode;
  className?: string;
}

export function FilterGroup({ label, children, className = "" }: FilterGroupProps) {
  // A caller-supplied className replaces the default gaps rather than merging
  // with them — two gap utilities on one element are settled by stylesheet
  // order, not by which one the caller meant.
  const gaps = className ? "" : "gap-x-2 gap-y-1";
  const row = <div className={`flex flex-wrap items-center ${gaps} ${label ? "" : className}`}>{children}</div>;
  if (!label) return row;
  return (
    <FilterField label={label} className={className}>
      {row}
    </FilterField>
  );
}

interface FilterHintProps {
  children: ReactNode;
  className?: string;
}

export function FilterHint({ children, className = "" }: FilterHintProps) {
  return <span className={`text-xs text-gray-400 ${className}`}>{children}</span>;
}

interface ViewControlsProps {
  /** True while the column order matches the registry order. */
  isDefaultOrder: boolean;
  onResetOrder: () => void;
  resourceKey: string;
  children?: ReactNode;
}

export function ViewControls({ isDefaultOrder, onResetOrder, resourceKey, children }: ViewControlsProps) {
  return (
    <>
      {children}
      {!isDefaultOrder && (
        <Button variant="secondary" onClick={onResetOrder}>
          Reset order
        </Button>
      )}
      <ColumnToggle resourceKey={resourceKey} />
    </>
  );
}
