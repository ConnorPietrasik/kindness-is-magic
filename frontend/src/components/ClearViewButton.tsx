import { Button } from "./Button";

interface ClearViewButtonProps {
  /** True while the saved list view (filters/sort/search/page/tab) differs from defaults. */
  isNonDefault: boolean;
  /** Reset the saved list view to defaults (pages own the reset logic). */
  onClear: () => void;
}

/**
 * ClearViewButton — resets a persisted list view (filters, sort, search, page,
 * tab) to defaults; shown only while the saved view differs. Deliberately does
 * NOT touch column visibility/order, table width, or page size — display
 * preferences with their own controls.
 */
export function ClearViewButton({ isNonDefault, onClear }: ClearViewButtonProps) {
  if (!isNonDefault) return null;

  return (
    <Button variant="secondary" type="button" onClick={onClear} title="Reset the saved view (filters, sort, search, page, tab) to defaults">
      Clear filters
    </Button>
  );
}
