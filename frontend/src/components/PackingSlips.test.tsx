import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PackingSlipItem, WishSummary } from "../types";
import { PackingSlipsView } from "./PackingSlips";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

function wish(
  id: number,
  display_id: string,
  type: WishSummary["type"],
  description: string,
  extra: Partial<WishSummary> = {}
): WishSummary {
  return {
    id,
    display_id,
    type,
    description,
    size: null,
    color: null,
    assigned_to_id: null,
    purchased_at: null,
    purchased_where: null,
    received_at: null,
    purchaser_note: null,
    printed_at: null,
    ...extra,
  };
}

const mockFamily: PackingSlipItem = {
  id: 5,
  display_id: "2-1",
  family_wish: "A weekend trip",
  people: [
    {
      display_id: "1",
      given_name: "Alice",
      role: "daughter",
      note: null,
      age: 10,
      // Declared fun-first on purpose — the slip prints practical before fun
      wishes: [wish(2, "1B", "fun", "LEGO"), wish(1, "1A", "practical", "Coat", { size: "S", color: "Blue" })],
    },
    {
      display_id: "2",
      given_name: "Bob",
      role: "son",
      note: null,
      age: 7,
      wishes: [wish(4, "2X", "adult", "Jacket")],
    },
  ],
};

const mockFamilyNoFun: PackingSlipItem = {
  id: 6,
  display_id: "2-2",
  family_wish: "Groceries",
  people: [
    {
      display_id: "1",
      given_name: "Carol",
      role: "mother",
      note: null,
      age: 30,
      wishes: [wish(5, "1A", "practical", "Rice")],
    },
  ],
};

function renderView(props: {
  data?: PackingSlipItem[] | undefined;
  isError?: boolean;
  error?: unknown;
  emptyMessage?: string;
  size?: "compact" | "full";
}) {
  return render(
    <PackingSlipsView
      data={"data" in props ? props.data : []}
      isError={props.isError ?? false}
      error={props.error ?? null}
      emptyMessage={props.emptyMessage ?? "No families are fully approved yet."}
      size={props.size}
    />
  );
}

/** Table rows of the rendered slips, header row first. */
function slipRows(): HTMLElement[] {
  return screen.getAllByRole("row");
}

/** One table row by index — the `!` is safe: tests assert the row count. */
function rowAt(index: number): HTMLElement {
  return slipRows()[index]!;
}

/** One cell of a table row by index. */
function cellFor(rowIndex: number, cellIndex: number): HTMLElement {
  return within(rowAt(rowIndex)).getAllByRole("cell")[cellIndex]!;
}

/** Tick boxes rendered in the document. */
function tickBoxes(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(".packing-slip-check"));
}

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("PackingSlipsView", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the API error detail when the query failed", () => {
    renderView({
      isError: true,
      error: { response: { data: { detail: "Server exploded" } } },
    });
    expect(screen.getByText("Server exploded")).toBeInTheDocument();
  });

  it("shows the empty state with the page-specific message", () => {
    renderView({ data: [], emptyMessage: "None of the selected families are ready for packing." });
    expect(screen.getByText("No packing slips found.")).toBeInTheDocument();
    expect(screen.getByText("None of the selected families are ready for packing.")).toBeInTheDocument();
  });

  it("renders one card per family with the family display ID", () => {
    renderView({ data: [mockFamily, mockFamilyNoFun] });
    expect(screen.getByRole("heading", { name: "2-1", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2-2", level: 2 })).toBeInTheDocument();
  });

  it("leads the list with the family wish as its own line", () => {
    renderView({ data: [mockFamily] });

    // Row 0 is the header; the family wish is the first checklist line
    expect(within(rowAt(0)).getByRole("columnheader", { name: "Gift" })).toBeInTheDocument();
    expect(rowAt(1)).toHaveTextContent("Family wish");
    expect(rowAt(1)).toHaveTextContent("A weekend trip");
    expect(rowAt(1).querySelector("h2")).toBeNull();
  });

  it("gives each gift its own line, practical before fun", () => {
    renderView({ data: [mockFamily] });

    // header + family wish + Alice's two gifts + Bob's gift
    expect(slipRows()).toHaveLength(5);
    expect(rowAt(2)).toHaveTextContent("Coat (S, Blue)");
    expect(rowAt(2)).toHaveTextContent("Practical");
    expect(rowAt(3)).toHaveTextContent("LEGO");
    expect(rowAt(3)).toHaveTextContent("Fun");
    expect(rowAt(4)).toHaveTextContent("Jacket");
    expect(rowAt(4)).toHaveTextContent("Adult");
  });

  it("puts a tick box on the left of every line, including the family wish", () => {
    const { container } = renderView({ data: [mockFamily] });
    // Family wish + Alice (2) + Bob (1)
    expect(tickBoxes(container)).toHaveLength(4);
    // Each box sits in the line's own leading cell
    expect(cellFor(1, 0).querySelector(".packing-slip-check")).toBeInTheDocument();
    expect(cellFor(3, 0).querySelector(".packing-slip-check")).toBeInTheDocument();
    expect(cellFor(1, 3)).toHaveTextContent("A weekend trip");
  });

  it("labels each line with the gift's family-scoped ID, not the person's", () => {
    renderView({ data: [mockFamily] });

    // The family wish owns the "F" slot; a person's wishes are their position
    // plus the type letter — the same IDs the wish cards and purchaser list use
    expect(cellFor(1, 1)).toHaveTextContent("F");
    expect(cellFor(2, 1)).toHaveTextContent("1A");
    expect(cellFor(3, 1)).toHaveTextContent("1B");
    expect(cellFor(4, 1)).toHaveTextContent("2X");
  });

  it("repeats the owner on every one of a person's lines", () => {
    renderView({ data: [mockFamily] });

    // Alice's two lines each carry her name and age — no blank gap down the
    // column, and both lines are complete (box, ID, person, gift)
    for (const row of [rowAt(2), rowAt(3)]) {
      expect(within(row).getAllByRole("cell")).toHaveLength(4);
      const person = within(row).getAllByRole("cell")[2]!;
      expect(person).toHaveTextContent("Alice");
      expect(person).toHaveTextContent("10");
    }
    expect(rowAt(3)).toHaveTextContent("LEGO");
    expect(within(rowAt(3)).getAllByRole("cell")[0]!.querySelector(".packing-slip-check")).toBeInTheDocument();
  });

  it("lists every wish a person has, not just one per type", () => {
    renderView({
      data: [
        {
          id: 7,
          display_id: "2-3",
          family_wish: "",
          people: [
            {
              display_id: "1",
              given_name: "Dave",
              role: "son",
              note: null,
              age: 12,
              wishes: [wish(1, "1A", "practical", "Boots"), wish(2, "1A", "practical", "Gloves")],
            },
          ],
        },
      ],
    });

    expect(screen.getByText("Boots")).toBeInTheDocument();
    expect(screen.getByText("Gloves")).toBeInTheDocument();
  });

  it("shows a dash row with an empty ID slot for a person with no wishes", () => {
    renderView({
      data: [
        {
          id: 8,
          display_id: "2-4",
          family_wish: "",
          people: [
            {
              display_id: "1",
              given_name: "Erin",
              role: "daughter",
              note: null,
              age: 5,
              wishes: [],
            },
          ],
        },
      ],
    });

    expect(screen.getByText("Erin")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    // Nothing to pack, so no wish ID to reference
    expect(screen.queryByText("1A")).not.toBeInTheDocument();
    expect(within(rowAt(1)).getAllByRole("cell")[1]).toHaveTextContent("");
  });

  it("shows a placeholder for families with no people", () => {
    renderView({
      data: [{ id: 9, display_id: "3-9", family_wish: "", people: [] }],
    });
    expect(screen.getByText("No family members.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("still lists the family wish when the family has no people", () => {
    renderView({
      data: [{ id: 10, display_id: "3-10", family_wish: "Blanket", people: [] }],
    });
    expect(screen.getByText("No family members.")).toBeInTheDocument();
    expect(screen.getByText("Blanket")).toBeInTheDocument();
    expect(screen.queryByText("A weekend trip")).not.toBeInTheDocument();
  });

  it("falls back to the error box when data is missing without an error flag", () => {
    // The pages guard loading with PageSpinner; `!data` reaching the view
    // means the fetch produced nothing — show the fallback, not a blank page.
    renderView({ data: undefined });
    expect(screen.getByText(/Unable to load packing slips/)).toBeInTheDocument();
  });

  it("print CSS packs families per page and leaves a cutting gap between them", () => {
    const { container } = renderView({ data: [mockFamily, mockFamilyNoFun] });
    const styleEl = container.querySelector("style");
    expect(styleEl).toBeTruthy();
    const css = styleEl ? (styleEl.textContent ?? "") : "";
    // Each family's slip stays unsplit across pages...
    expect(css).toContain("break-inside: avoid");
    // ...but compact cards never force a page break after each family
    // (the full-size rules do, under their own selector)
    const compactCard = css.slice(
      css.indexOf(".packing-slip-list--compact .packing-slip-card"),
      css.indexOf(".packing-slip-list--compact .packing-slip-card:first-child")
    );
    expect(compactCard).not.toContain("break-after: page");
    expect(compactCard).not.toContain("page-break-after: always");
    // ...and the gap between slips is wide enough to cut in
    expect(css).toContain("margin-top: 24px !important");
    expect(css).toContain("border: 1px solid #000 !important");
    // No cell grid — the slip's outline is the only printed rule, so the
    // sheet reads as a list rather than a spreadsheet
    expect(css).toContain(".packing-slip-td { border: none !important; }");
    expect(css).not.toContain(".packing-slip-th, .packing-slip-td { border: 1px solid #000 !important; }");
  });

  it("defaults to the compact size", () => {
    const { container } = renderView({ data: [mockFamily] });

    expect(container.querySelector(".packing-slip-list")).toHaveClass("packing-slip-list--compact");
  });

  it("full size renders the same slips once, in larger type, one per page", () => {
    const { container } = renderView({ data: [mockFamily, mockFamilyNoFun], size: "full" });

    expect(container.querySelector(".packing-slip-list")).toHaveClass("packing-slip-list--full");
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "2-1", level: 2 })).toHaveClass("text-4xl");
    // Content is identical to compact: per family, family wish + one row per gift
    expect(slipRows()).toHaveLength(8);
    expect(tickBoxes(container)).toHaveLength(6);
    expect(rowAt(2)).toHaveTextContent("Coat (S, Blue)");
    // Print CSS gives each card a full landscape page, except the last
    const css = container.querySelector("style")?.textContent ?? "";
    const fullCard = css.slice(
      css.indexOf(".packing-slip-list--full .packing-slip-card"),
      css.indexOf(".packing-slip-list--full .packing-slip-card:last-child")
    );
    expect(fullCard).toContain("min-height: 7.6in");
    // The card is a flex column so its table stretches to fill the page
    expect(fullCard).toContain("display: flex");
    expect(fullCard).toContain("flex-direction: column");
    const printCss = css.slice(css.indexOf("@media print"));
    const fullTable = printCss.slice(
      printCss.indexOf(".packing-slip-list--full .packing-slip-table"),
      printCss.indexOf(".packing-slip-list--full .packing-slip-th")
    );
    expect(fullTable).toContain("flex: 1");
    // Headers and gift-type tags scale with the 22px body in print
    const fullTh = printCss.slice(
      printCss.indexOf(".packing-slip-list--full .packing-slip-th"),
      printCss.indexOf(".packing-slip-list--full .packing-slip-td")
    );
    expect(fullTh).toContain("font-size: 16px");
    const fullGiftType = printCss.slice(
      printCss.indexOf(".packing-slip-list--full .packing-slip-gift-type"),
      printCss.indexOf(".packing-slip-list--full .packing-slip-th-check")
    );
    expect(fullGiftType).toContain("font-size: 16px");
    // The tick column widens with the 26px box, keeping its gutter from the IDs
    const fullCheckColumn = printCss.slice(
      printCss.indexOf(".packing-slip-list--full .packing-slip-th-check"),
      printCss.indexOf(".packing-slip-list--full .packing-slip-check")
    );
    expect(fullCheckColumn).toContain("width: 40px");
    // ...and with the 16px body on screen
    const screenCss = css.slice(0, css.indexOf("@media print"));
    const screenTh = screenCss.slice(
      screenCss.indexOf(".packing-slip-list--full .packing-slip-th"),
      screenCss.indexOf(".packing-slip-list--full .packing-slip-gift-type")
    );
    expect(screenTh).toContain("font-size: 12px");
    const screenGiftType = screenCss.slice(screenCss.indexOf(".packing-slip-list--full .packing-slip-gift-type"));
    expect(screenGiftType).toContain("font-size: 12px");
    expect(fullCard).toContain("break-after: page");
    expect(fullCard).toContain("page-break-after: always");
    expect(css).toContain(".packing-slip-list--full .packing-slip-card:last-child");
    const lastChild = css.slice(css.indexOf(".packing-slip-list--full .packing-slip-card:last-child"));
    expect(lastChild).toContain("break-after: auto");
    expect(lastChild).toContain("page-break-after: auto");
    // Larger print type than compact
    expect(css).toContain(".packing-slip-list--full .packing-slip-family-id");
    expect(css).toContain("font-size: 36px !important");
  });
});
