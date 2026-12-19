/** Wish cell components and marks for person list tables. */

import type { WishSummary } from "../types";
import { Td } from "./Table";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Format a wish as "Description (size, color)" — present parts joined by ", ",
 * parentheses omitted when both are empty (e.g. "Sweater (M, Blue)", "Sweater").
 */
export function wishText(wish: { description: string; size: string | null; color: string | null }): string {
  const parts = [wish.size, wish.color].filter((p): p is string => p != null && p !== "");
  return parts.length > 0 ? `${wish.description} (${parts.join(", ")})` : wish.description;
}

/* ------------------------------------------------------------------ */
/* Wish count mark                                                      */
/* ------------------------------------------------------------------ */

/**
 * ``(A/B)`` for a child's practical + fun pair, ``(X)`` for an adult's single
 * wish. Age decides the set — every write path enforces it. Reading the row's
 * wishes instead would be blank on the deleted list, which doesn't load them.
 */
export function WishCountMark({ age }: { age: number }) {
  const isAdult = age >= 18;
  return (
    <span className="ml-1 whitespace-nowrap" title={isAdult ? "One wish: adult (X)" : "Two wishes: practical (A) + fun (B)"}>
      {isAdult ? "(X)" : "(A/B)"}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Adult — single wish spanning both columns                           */
/* ------------------------------------------------------------------ */

/** Renders an adult's single wish across Fun + Practical columns (colSpan=2). */
export function WishCellAdult({ wishes }: { wishes: WishSummary[] }) {
  const wish = wishes.find((w) => w.type === "adult");
  return <Td colSpan={2}>{wish ? wishText(wish) : "—"}</Td>;
}

/* ------------------------------------------------------------------ */
/* Child — single wish type column                                     */
/* ------------------------------------------------------------------ */

/** Renders a single wish-type column (fun or practical) for a child. */
export function WishCellType({ wishes, type }: { wishes: WishSummary[]; type: "fun" | "practical" }) {
  const wish = wishes.find((w) => w.type === type);
  return <Td>{wish ? wishText(wish) : "—"}</Td>;
}
