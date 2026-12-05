/**
 * ColumnHeader — sortable table column header with an optional per-column search input.
 *
 * The label button requests a sort on click (the parent owns the
 * asc → desc → clear cycle and renders state via *sortField*); the arrow
 * next to the label is always visible — a light-grey double arrow when
 * idle, a dark single arrow for the active direction — so sortability is
 * clear before the first click. Pass `sortable: false` for a column with no
 * sort behavior (e.g. it carries a per-column filter instead): the label
 * renders as plain text, with no arrow — and the sort props (*sortField*,
 * *onSort*) aren't required at all. The search input renders per
 * *searchKind* — "text" sends its value as one list param named *field*,
 * "date" sends `<field>_from` / `<field>_to` day params.
 * Date boxes are icon-only while empty (the "date-empty" class hides the
 * mm/dd/yyyy placeholder text — see index.css) and expand when a day is
 * picked. Columns without a *searchKind* (e.g. sort-only or presentational)
 * get no input.
 */

interface ColumnHeaderBaseProps {
  label: string;
  /** List-param field (column key, except assigned_to → assigned_to_name). */
  field: string;
  /** Per-column search input kind; undefined → no input. */
  searchKind?: "text" | "date";
  /** Active per-column search values, keyed by list-param field. */
  columnSearch: Record<string, string>;
  onSearchChange: (key: string, value: string) => void;
}

/**
 * Sortable by default. `sortable: false` renders the label as plain text
 * (presentational or unsortable column) and drops the sort props entirely —
 * a column without sort behavior has no *sortField* or *onSort* to pass.
 */
type ColumnHeaderProps = ColumnHeaderBaseProps &
  ({ sortable?: true; sortField: string; onSort: (field: string) => void } | { sortable: false });

export function ColumnHeader(props: ColumnHeaderProps) {
  const { label, field, searchKind, columnSearch, onSearchChange } = props;
  const sortField = props.sortable === false ? "" : props.sortField;
  const direction = sortField === field ? "ascending" : sortField === `-${field}` ? "descending" : null;
  const arrow = direction === "ascending" ? "↑" : direction === "descending" ? "↓" : "⇅";
  const arrowClass = direction ? "text-gray-800" : "text-gray-300";
  const inputClass =
    "rounded border border-gray-200 px-1.5 py-0.5 text-xs outline-none transition-colors focus:border-btn-start focus:ring-1 focus:ring-btn-start/20";
  // From/to day boxes collapse to the calendar icon while empty and expand
  // to show the date once one is picked (the "date-empty" class hides the
  // mm/dd/yyyy placeholder text in index.css).
  const dateInput = (key: string, ariaLabel: string) => (
    <input
      type="date"
      aria-label={ariaLabel}
      value={columnSearch[key] ?? ""}
      onChange={(e) => onSearchChange(key, e.target.value)}
      className={`${(columnSearch[key] ?? "") ? "w-full min-w-0" : "w-8 date-empty"} ${inputClass}`}
      autoComplete="off"
    />
  );
  return (
    <div className="flex flex-col gap-1">
      {props.sortable === false ? (
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">{label}</span>
      ) : (
        <button
          type="button"
          onClick={() => props.onSort(field)}
          aria-label={direction ? `Sort by ${label}, ${direction}` : `Sort by ${label}`}
          className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-gray-500 transition-colors hover:text-gray-700"
        >
          {label}
          <span aria-hidden="true" className={`text-[10px] ${arrowClass}`}>
            {arrow}
          </span>
        </button>
      )}
      {searchKind === "text" && (
        <input
          type="text"
          placeholder="Filter…"
          aria-label={`Filter by ${label}`}
          value={columnSearch[field] ?? ""}
          onChange={(e) => onSearchChange(field, e.target.value)}
          className={`w-full ${inputClass}`}
          autoComplete="off"
        />
      )}
      {searchKind === "date" && (
        <div className="flex items-center gap-1">
          {dateInput(`${field}_from`, `${label} from`)}
          {dateInput(`${field}_to`, `${label} to`)}
        </div>
      )}
    </div>
  );
}
