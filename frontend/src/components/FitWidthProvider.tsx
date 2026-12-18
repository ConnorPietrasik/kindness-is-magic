/** FitWidthProvider — aligns page content width with a fit-mode table. */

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
