/** Hook for measuring the intrinsic one-line width of a set of table cells. */

import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Measures how wide a cell's flex row of children would be on a single line,
 * across every registered cell, so a fixed-width column (e.g. Actions) can
 * default to its widest content without wrapping.
 *
 * Attach `cellRef(key)` to each measured `<td>` (keyed by the row's id —
 * string or number). After
 * every commit the hook reports `width` — the largest cell's intrinsic width
 * (cell padding + children's widths + flex gaps), rounded up — or `null`
 * before the first measurement. Only the row's direct children are measured,
 * so out-of-flow content inside a child (e.g. an open dropdown popup, which is
 * `position: fixed`) can't inflate the result.
 *
 * The measurement re-runs on every render: button labels ("Edit" → "Done",
 * "Mark purchased" → "Unmark purchased") and page contents change what fits.
 */
export function useContentColumnWidth() {
  const cells = useRef(new Map<string, HTMLTableCellElement>());
  const [width, setWidth] = useState<number | null>(null);

  const cellRef = useCallback(
    (key: string | number) => (node: HTMLTableCellElement | null) => {
      const id = String(key);
      if (node) cells.current.set(id, node);
      else cells.current.delete(id);
    },
    []
  );

  // No deps: re-measure after every commit.
  useLayoutEffect(() => {
    let max = 0;
    for (const cell of cells.current.values()) {
      const row = cell.firstElementChild;
      if (!(row instanceof HTMLElement)) continue;
      const side = (value: string) => Number.parseFloat(value) || 0;
      const cellStyle = window.getComputedStyle(cell);
      const padding = side(cellStyle.paddingLeft) + side(cellStyle.paddingRight);
      const gap = Number.parseFloat(window.getComputedStyle(row).columnGap) || 0;
      const children = Array.from(row.children) as HTMLElement[];
      const content = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
      max = Math.max(max, padding + content + gap * Math.max(0, children.length - 1));
    }
    // Nothing measured yet (no cells registered) — keep the previous value.
    if (max === 0) return;
    const next = Math.ceil(max);
    setWidth((prev) => (prev === next ? prev : next));
  });

  return { cellRef, width };
}
