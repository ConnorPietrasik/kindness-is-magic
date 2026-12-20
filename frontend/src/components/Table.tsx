import { forwardRef, memo, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { FitWidthContext } from "./FitWidthProvider";
import { DROP_INDICATORS, useTrailingDrop } from "./ResizeTh";

/**
 * The wrapper's content-box width — computed the way ResizeObserver reports
 * it (`contentRect.width`: client box minus horizontal padding), so the
 * pre-paint measurement and the observer's value can never disagree.
 */
function contentWidth(node: HTMLElement): number {
  const style = window.getComputedStyle(node);
  const pad = (value: string) => Number.parseFloat(value) || 0;
  return node.clientWidth - pad(style.paddingLeft) - pad(style.paddingRight);
}

interface TableProps {
  className?: string;
  children?: ReactNode;
  /**
   * Per-column pixel widths — renders a `<colgroup>` and fixed layout. If the
   * widths don't fit, the table keeps its full width and the wrapper scrolls.
   */
  columns?: number[];
  /**
   * How leftover container width is distributed when the columns don't fill
   * the wrapper. "last" (default) gives it all to the last column — the usual
   * case, where the last column is Actions. "spread" divides it evenly across
   * the columns, for tables whose last column is data (e.g. the campaign
   * list, which has no Actions column).
   */
  slackMode?: "last" | "spread";
  /**
   * Fit mode (the width preference's "Fit"): the table is exactly the sum of
   * the column widths — leftover container width is not redistributed, and
   * the wrapper scrolls when the columns exceed the container. The wrapper
   * shrink-wraps the table and centers it, so the card's border tracks the
   * table's right edge instead of leaving blank card to its right. Inside a
   * `FitWidthProvider` it also reports its width, capping the page content
   * above it to the table's width. Pairs with
   * `useTableWidth`'s `fitColumns`.
   */
  fit?: boolean;
}

/**
 * Table — styled table wrapper with overflow handling.
 *
 * The header row pins under the app's header bar while the page scrolls.
 *
 * Not memoized: callers build the `columns` array fresh each render, so a
 * reference-equality memo would never short-circuit.
 */
export function Table({ className = "", children, columns, slackMode = "last", fit = false }: TableProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const reportFitWidth = useContext(FitWidthContext);
  const cols = columns ?? [];
  const sized = cols.length > 0;
  const baseWidth = cols.reduce((sum, width) => sum + width, 0);

  useLayoutEffect(() => {
    // In fit mode the width never depends on the container, so there is
    // nothing to observe.
    if (!sized || fit || typeof ResizeObserver === "undefined") return;
    const node = wrapperRef.current;
    if (!node) return;
    // Measure before the first paint so the table never renders one frame at
    // its base width (the ResizeObserver callback alone fires a beat late).
    setAvailable(Math.round(contentWidth(node)));
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setAvailable(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [sized, fit]);

  useLayoutEffect(() => {
    // Report the fit width to an enclosing <FitWidthProvider> so the page
    // content above the table can be capped to the table's width. Derived
    // from the columns, never from the measured wrapper — a clamped ancestor
    // can't feed a stale width back in. Includes the wrapper's borders so a
    // consumer using it as a max-width hugs the shrink-wrapped wrapper exactly.
    if (!fit || !sized) return;
    const node = wrapperRef.current;
    if (!node) return;
    const style = window.getComputedStyle(node);
    const border = (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
    reportFitWidth(baseWidth + border);
    return () => reportFitWidth(null);
  }, [fit, sized, baseWidth, reportFitWidth]);

  const slack = sized && !fit ? Math.max(0, available - baseWidth) : 0;
  // "spread" gives each column an even share; the last column takes the
  // remainder so rounding never loses a pixel.
  const share = slackMode === "spread" ? Math.floor(slack / cols.length) : 0;
  const slackFor = (index: number) =>
    slackMode === "spread"
      ? index === cols.length - 1
        ? slack - share * (cols.length - 1)
        : share
      : index === cols.length - 1
        ? slack
        : 0;

  return (
    <div
      ref={wrapperRef}
      className={`overflow-x-auto rounded-xl border border-gray-200 bg-white ${
        // Fit mode: hug the table and center it on the page. `w-fit` is safe
        // here only because fit mode never measures the wrapper (see the
        // effect above) — as a container class feeding the measured width
        // it would be the fit-content loop `useTableWidth` avoids.
        fit && sized ? "w-fit max-w-full mx-auto" : ""
      } ${
        // Sticky header. `overflow-x-auto` alone would make the wrapper a
        // scroll container in both axes, pinning the header to a box that never
        // scrolls vertically; `overflow-y-clip` takes the y axis out of that set
        // and leaves the horizontal scroller alone. Scoped to `thead th` so a
        // `<tfoot>` or a body row-header never picks the contract up.
        // The hairline is a shadow rather than a `border-b` because a
        // collapsed table border does not paint on a stuck cell, and it carries
        // its gray inline: a `shadow-<color>` utility would set
        // `--tw-shadow-color` on the cell, and any other shadow on the cell
        // (DraggableTh's drop indicator) resolves its color through that same
        // variable.
        "overflow-y-clip [&_thead_th]:sticky [&_thead_th]:top-(--header-bar-height) [&_thead_th]:z-20 [&_thead_th]:bg-gray-50 [&_thead_th]:shadow-[inset_0_-1px_0_0_var(--color-gray-200)]"
      } ${className}`}
    >
      <table
        className={`text-left text-sm ${sized ? "table-fixed" : "w-full"}`}
        {...(sized && { style: { width: baseWidth + slack, minWidth: baseWidth } })}
      >
        {sized && (
          <colgroup>
            {cols.map((width, index) => (
              <col key={index} style={{ width: width + slackFor(index) }} />
            ))}
          </colgroup>
        )}
        {children}
      </table>
    </div>
  );
}

interface TableHeadProps {
  children?: ReactNode;
}

/**
 * TableHead — header row with uppercase muted text.
 */
export const TableHead = memo(({ children }: TableHeadProps) => (
  <thead>
    <tr>{children}</tr>
  </thead>
));

interface TableBodyProps {
  children?: ReactNode;
}

/**
 * TableBody — body wrapper.
 */
export const TableBody = memo(({ children }: TableBodyProps) => <tbody className="divide-y divide-gray-100">{children}</tbody>);

interface ThProps {
  children?: ReactNode;
  colSpan?: number;
  /** Drop the horizontal padding and center the content — for content-sized columns (e.g. the select-all checkbox) where `px-4` would overflow the cell. */
  bare?: boolean;
  /**
   * Makes this cell a drop target for a column-reorder drag: dropping on it
   * moves the dragged column to the end of the order. For the fixed trailing
   * column (Actions), which has no key of its own to reorder against. See
   * `useTrailingDrop`.
   */
  onDropToEnd?: (dragged: string[]) => void;
}

/**
 * Th — header cell.
 */
export const Th = memo(({ children, colSpan, bare = false, onDropToEnd }: ThProps) => {
  const { dropActive, thProps } = useTrailingDrop(onDropToEnd);
  return (
    <th
      {...(colSpan !== undefined && { colSpan })}
      {...thProps}
      className={`py-3 text-xs font-semibold uppercase tracking-wider text-gray-500 ${bare ? "text-center" : "px-4"} ${
        dropActive ? DROP_INDICATORS.before : ""
      }`}
    >
      {children}
    </th>
  );
});

interface TrProps extends React.HTMLAttributes<HTMLTableRowElement> {
  className?: string;
  children?: ReactNode;
}

/**
 * Tr — body row.
 */
export const Tr = forwardRef<HTMLTableRowElement, TrProps>(function Tr({ className = "", children, ...props }, ref) {
  return (
    <tr ref={ref} className={`transition-colors hover:bg-violet-100 ${className}`} {...props}>
      {children}
    </tr>
  );
});

interface TdProps {
  className?: string;
  children?: ReactNode;
  colSpan?: number;
  /** Drop the horizontal padding and center the content — for content-sized columns (e.g. row checkboxes) where `px-4` would overflow the cell. */
  bare?: boolean;
}

/**
 * Td — body cell. Wraps and top-aligns so a narrow column grows down instead of
 * clipping; `whitespace-nowrap` on a cell still wins.
 */
export const Td = memo(
  forwardRef<HTMLTableCellElement, TdProps>(function Td({ className = "", children, colSpan, bare = false }, ref) {
    return (
      <td
        ref={ref}
        {...(colSpan !== undefined && { colSpan })}
        className={`break-words py-3 align-top text-gray-700 ${bare ? "text-center" : "px-4"} ${className}`}
      >
        {children}
      </td>
    );
  })
);
