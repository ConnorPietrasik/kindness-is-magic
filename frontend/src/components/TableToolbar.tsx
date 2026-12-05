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
  className?: string;
}

export function TableToolbar({ children, actions, className = "" }: TableToolbarProps) {
  return (
    <div className={`mb-4 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm ${className}`}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {children}
        {actions != null && <div className="ml-auto flex flex-wrap items-center gap-2 self-end">{actions}</div>}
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

interface ViewControlsSharedProps {
  /** True while the column order matches the registry order. */
  isDefaultOrder: boolean;
  onResetOrder: () => void;
  resourceKey: string;
  children?: ReactNode;
}

/**
 * The clear-view pair is all-or-nothing: passing `onClearView` requires
 * `isViewNonDefault`, because a handler without the flag would silently hide
 * the button.
 */
type ViewControlsProps = ViewControlsSharedProps &
  (
    | {
        // Omit both to hide "Clear filters" — for pages that keep no saved view.
        onClearView?: undefined;
        isViewNonDefault?: undefined;
      }
    | {
        // Escape hatch back to defaults.
        onClearView: () => void;
        // True while the saved list view (filters/sort/page/tab) differs from defaults.
        isViewNonDefault: boolean;
      }
  );

export function ViewControls({ isDefaultOrder, onResetOrder, resourceKey, children, onClearView, isViewNonDefault }: ViewControlsProps) {
  return (
    <>
      {children}
      {onClearView != null && <ClearViewButton isNonDefault={isViewNonDefault ?? false} onClear={onClearView} />}
      {!isDefaultOrder && (
        <Button variant="secondary" onClick={onResetOrder}>
          Reset order
        </Button>
      )}
      <ColumnToggle resourceKey={resourceKey} />
    </>
  );
}
