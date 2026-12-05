/**
 * FitWidthProvider — aligns page content width with a fit-mode table.
 *
 * In the width preference's "Fit" mode a <Table> is exactly the sum of its
 * column widths, shrink-wrapped and centered on the page. The rest of the
 * page content (header, tabs, toolbar, forms) would otherwise lay out at full
 * width around it. Wrapping the page content in this provider lets a fit-mode
 * <Table> report its width, and the provider caps the content to match — the
 * same effect the compact/wide width classes have on <main>.
 *
 * Only fit-mode tables report; compact/wide/full tables leave the content at
 * its natural width. The reported width is derived from the table's own
 * columns (never from the measured container), so capping an ancestor cannot
 * feed back into the table's layout — the fit-content loop `useTableWidth`
 * avoids by giving "fit" no container class.
 */

import { createContext, type ReactNode, useState } from "react";

/** Reports a fit table's width, or null when no fit table is on screen. */
export type FitWidthReporter = (width: number | null) => void;

export const FitWidthContext = createContext<FitWidthReporter>(() => {});

export function FitWidthProvider({ children }: { children: ReactNode }) {
  const [fitWidth, setFitWidth] = useState<number | null>(null);

  return (
    <FitWidthContext.Provider value={setFitWidth}>
      <div className="mx-auto" style={fitWidth !== null ? { maxWidth: fitWidth } : undefined}>
        {children}
      </div>
    </FitWidthContext.Provider>
  );
}
