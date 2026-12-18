import { Button } from "./Button";

interface ClearViewButtonProps {
  /** True while the saved list view (filters/sort/search/page/tab) differs from defaults. */
  isNonDefault: boolean;
  /** Reset the saved list view to defaults (pages own the reset logic). */
  onClear: () => void;
}

/**
 * ClearViewButton — "obvious escape hatch" for persisted list views.
 *
 * List pages persist their view state (filters, sort, search, page, tab) in
 * localStorage so a view survives navigating away and back. This button
 * appears only while the saved view differs from defaults and resets it in
 * one click — so a stale view from a previous session can always be dismissed
 * without hunting each control down. On pages with an active/deleted tab,
 * clearing also returns to the active tab.
 *
 * Placement: table pages render it via `TableToolbar`'s `clearView` prop, on
 * its own right-aligned row above the filter row — never inside the wrapping
 * cluster, where revealing it would reshuffle (or wrap) the controls beside
 * it. Pages with a roomy header may render it directly in the header instead.
 *
 * Deliberately does NOT touch column visibility/order, table width or the page
 * size — those are display preferences with their own controls, not part of
 * the view. "Clear filters" puts the page back on 1; the "Per page" selector
 * keeps whatever you picked.
 */
export function ClearViewButton({ isNonDefault, onClear }: ClearViewButtonProps) {
  if (!isNonDefault) return null;

  return (
    <Button variant="secondary" type="button" onClick={onClear} title="Reset the saved view (filters, sort, search, page, tab) to defaults">
      Clear filters
    </Button>
  );
}
