import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import type { PurchaserWishesListParams } from "../lib/api";
import * as api from "../lib/api";
import { auth } from "../lib/queryKeys";
import { headerUser } from "../test/fixtures";
import type { PurchaserWishListResponse, PurchaserWishSummary, WishDetail } from "../types";
import PurchaserAssignedGifts from "./PurchaserAssignedGifts";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const wishBase = {
  person_id: 1,
  person_role: null,
  person_age: null,
  person_note: null,
  family_bio: null,
  family_cash_only: false,
  referrer_pickup_window: null,
  created_at: "2026-01-15T10:30:00Z",
  assigned_to_id: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
};

const adminLockedWish: PurchaserWishSummary = {
  ...wishBase,
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Coat",
  size: "S",
  color: "Blue",
  person_given_name: "Alice",
  person_role: "daughter",
  person_age: 8,
  person_note: "Likes blue",
  family_bio: "A family that loves board games",
  family_cash_only: true,
  referrer_pickup_window: "2026-06-01T09:00:00Z",
  family_id: 5,
  family_display_id: "2-1",
  wish_approval_status: "fully_approved",
};

const unapprovedWish: PurchaserWishSummary = {
  ...wishBase,
  id: 2,
  display_id: "2-2-F",
  type: "fun",
  description: "LEGO",
  size: null,
  color: null,
  person_given_name: null,
  family_id: 6,
  family_display_id: "2-2",
  wish_approval_status: "entering_wishes",
};

const mockWishDetail: WishDetail = {
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Coat",
  size: "S",
  color: "Blue",
  assigned_to_id: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
  person_id: 1,
  person_given_name: "Alice",
  person_family_name: "The Johnsons",
};

function listResponse(wishes: PurchaserWishSummary[]): PurchaserWishListResponse {
  return { wishes, total: wishes.length, page: 1, page_size: 50, total_pages: 1 };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/purchaser/gifts"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <PurchaserAssignedGifts />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

/** Renders the page and the wish-card sheet route (as a location probe), so
    print navigation is asserted on the resulting URL. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderWithPrintRoute() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/purchaser/assigned-gifts"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <Routes>
              <Route path="/purchaser/assigned-gifts" element={<PurchaserAssignedGifts />} />
              <Route path="/purchaser/wish-cards" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("PurchaserAssignedGifts", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("renders assigned wishes and only links admin-locked families", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish, unapprovedWish],
      total: 2,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Coat")).toBeInTheDocument();
    });

    // The Family column is hidden by default (a subset of the display_id) —
    // reveal it via Table settings to check the cell's link gating
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    await user.click(screen.getByLabelText("Family"));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.getByRole("columnheader", { name: "Family" })).toBeInTheDocument());

    // Admin-locked family links to the public wishlist
    expect(screen.getByText("2-1", { selector: "a" })).toHaveAttribute("href", "/families/5/wish-list");
    // Family-locked family has no public page — plain text, no link
    expect(screen.queryByText("2-2", { selector: "a" })).not.toBeInTheDocument();
  });

  it("highlights received wish rows with a soft green background", async () => {
    const receivedWish: PurchaserWishSummary = {
      ...adminLockedWish,
      id: 3,
      display_id: "2-3-1A",
      description: "Hat",
      received_at: "2026-02-01",
    };
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, receivedWish]));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Coat")).toBeInTheDocument();
    });

    const receivedRow = screen.getByText("Hat").closest("tr");
    expect(receivedRow).not.toBeNull();
    expect(receivedRow).toHaveClass("bg-green-50");

    const unreceivedRow = screen.getByText("Coat").closest("tr");
    expect(unreceivedRow).not.toBeNull();
    expect(unreceivedRow).not.toHaveClass("bg-green-50");
  });

  it("renders the table at wide width by default", async () => {
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish]));

    renderPage();

    await screen.findByText("Coat");

    // The purchaser page defaults to wide (its table has fewer columns than
    // the compact-default list pages) — <main> carries the width class
    const main = document.querySelector("main");
    expect(main).toHaveClass("max-w-7xl");
    expect(main).not.toHaveClass("max-w-[960px]");
  });

  it("shows the fixed ID column with each wish's display_id", async () => {
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish, unapprovedWish],
      total: 2,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Coat")).toBeInTheDocument();
    });

    expect(screen.getByRole("columnheader", { name: "ID" })).toBeInTheDocument();
    // Person wish → person display_id + type letter; family wish → family display_id + "-F"
    expect(screen.getByText("2-1-1A")).toBeInTheDocument();
    expect(screen.getByText("2-2-F")).toBeInTheDocument();
  });

  it("marks a wish as purchased through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    const markSpy = vi.spyOn(api, "purchaserMarkPurchased").mockResolvedValue(mockWishDetail);

    renderPage();

    await user.click(await screen.findByRole("button", { name: "Mark purchased" }));

    await user.type(await screen.findByLabelText("Purchased Where"), "Amazon");
    // Dialog confirm shares the label — it is the last matching button
    const buttons = screen.getAllByRole("button", { name: "Mark purchased" });
    const confirmButton = buttons[buttons.length - 1];
    if (!confirmButton) throw new Error("confirm button not found");
    await user.click(confirmButton);

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "Amazon" }));
    });
  });

  it("unmarks a purchased wish through the confirmation dialog", async () => {
    const user = userEvent.setup();
    const purchasedWish: PurchaserWishSummary = {
      ...adminLockedWish,
      id: 4,
      display_id: "2-1-2B",
      description: "Gloves",
      purchased_at: "2025-12-01",
      purchased_where: "Target",
    };
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([purchasedWish]));
    const unmarkSpy = vi.spyOn(api, "purchaserUnmarkPurchased").mockResolvedValue(mockWishDetail);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Gloves")).toBeInTheDocument();
    });

    // A purchased row shows the undo button instead of "Mark purchased"
    expect(screen.queryByRole("button", { name: "Mark purchased" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unmark purchased" }));

    // Confirmation dialog opens; cancelling does not call the API
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Unmark this wish as purchased?")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(unmarkSpy).not.toHaveBeenCalled();

    // Reopening and confirming calls the API
    await user.click(screen.getByRole("button", { name: "Unmark purchased" }));
    const reopened = await screen.findByRole("alertdialog");
    await user.click(within(reopened).getByRole("button", { name: "Yes, unmark" }));

    await waitFor(() => {
      expect(unmarkSpy).toHaveBeenCalledWith(4);
    });
  });

  it("refetches with the wish type filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });

    renderPage();

    await screen.findByText("Coat");
    await user.selectOptions(screen.getByLabelText("Gift type filter"), "family");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ wish_type: "family" }));
    });
  });

  it("refetches with the received filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish]));

    renderPage();

    await screen.findByText("Coat");
    await user.selectOptions(screen.getByLabelText("Received filter"), "false");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ received: "false" }));
    });
  });

  it("refetches with the debounced search query", async () => {
    const user = userEvent.setup();
    // Auto-advance time so debounce fires quickly without freezing waitFor/userEvent
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      const listSpy = vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
        wishes: [adminLockedWish],
        total: 1,
        page: 1,
        page_size: 50,
        total_pages: 1,
      });

      renderPage();

      await screen.findByText("Coat");
      await user.type(screen.getByPlaceholderText("Search every column…"), "coat");

      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: "coat" }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("batch marks selected wishes through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish, unapprovedWish],
      total: 2,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    const batchSpy = vi.spyOn(api, "purchaserBatchMarkPurchased").mockResolvedValue({ marked_count: 2 });

    renderPage();

    // Select both rows, then open the batch dialog from the header button
    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark purchased (2)" }));

    await user.type(await screen.findByLabelText("Purchased Where"), "Amazon");
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1, 2], purchased_where: "Amazon", received_at: "" }));
    });
    // Success toast + selection cleared
    await waitFor(() => {
      expect(screen.getByText("2 wishes marked as purchased")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark purchased (0)" })).toBeDisabled();
    });
  });

  it("batch marks selected wishes printed (no dialog) and the kebab swaps with printed_at", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish, { ...unapprovedWish, printed_at: "2026-06-01T09:00:00Z" }],
      total: 2,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    const batchSpy = vi.spyOn(api, "purchaserBatchMarkPrinted").mockResolvedValue({ printed_count: 2 });

    renderPage();

    // Kebab: Mark printed on the unmarked row, Mark unprinted on the marked one
    const coatRow = (await screen.findByText("Coat")).closest("tr");
    const legoRow = screen.getByText("LEGO").closest("tr");
    if (!coatRow || !legoRow) throw new Error("rows not found");
    await user.click(within(coatRow).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Mark printed" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Mark unprinted" })).not.toBeInTheDocument();

    // Batch button over the selection
    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(screen.getByRole("button", { name: "Mark printed (2)" }));
    await waitFor(() => expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2] }));
    await waitFor(() => {
      expect(screen.getByText("2 wishes marked as printed")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark printed (0)" })).toBeDisabled();
    });
  });

  it("batch marks selected wishes received through the dialog", async () => {
    const user = userEvent.setup();
    // Freeze the clock at Pacific noon on 2026-03-15 so the dialog's nowDate()
    // prefill is deterministic — no midnight-straddle race against the real clock
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    vi.setSystemTime(new Date("2026-03-15T20:00:00Z"));
    try {
      vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
        wishes: [adminLockedWish, unapprovedWish],
        total: 2,
        page: 1,
        page_size: 50,
        total_pages: 1,
      });
      const batchSpy = vi.spyOn(api, "purchaserBatchMarkReceived").mockResolvedValue({ received_count: 2 });

      renderPage();

      await user.click(await screen.findByLabelText("Select all wishes on this page"));
      await user.click(await screen.findByRole("button", { name: "Mark received (2)" }));

      // The dialog prefills today — accept it as-is
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByLabelText("Received At")).toHaveValue("2026-03-15");
      await user.click(dialog.getByRole("button", { name: "Mark received" }));

      await waitFor(() => {
        expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: "2026-03-15" });
      });
      // Success toast + selection cleared
      await waitFor(() => {
        expect(screen.getByText("2 wishes marked as received")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Mark received (0)" })).toBeDisabled();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears checkbox selection when the purchased filter changes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes")
      .mockResolvedValueOnce({
        wishes: [adminLockedWish, unapprovedWish],
        total: 2,
        page: 1,
        page_size: 50,
        total_pages: 1,
      })
      // Faithful to the API: under "Purchased" only purchased wishes come back
      .mockResolvedValueOnce({
        wishes: [{ ...adminLockedWish, purchased_at: "2025-06-01" }],
        total: 1,
        page: 1,
        page_size: 50,
        total_pages: 1,
      });

    renderPage();

    await screen.findByText("Coat");
    await user.click(screen.getByLabelText("Select all wishes on this page"));
    expect(screen.getByRole("button", { name: "Mark purchased (2)" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Purchased filter"), "true");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mark purchased (0)" })).toBeInTheDocument();
    });
  });

  it("sends the changed purchaser note on save", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue({
      wishes: [adminLockedWish],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    vi.spyOn(api, "purchaserGetWish").mockResolvedValue(mockWishDetail);
    const updateSpy = vi.spyOn(api, "purchaserUpdateWish").mockResolvedValue(mockWishDetail);

    const { container } = renderPage();

    await user.click(await screen.findByRole("button", { name: "Edit" }));

    // The note textarea has no associated label — select it directly
    const textarea = (await waitFor(() => {
      const el = container.querySelector("textarea");
      if (!el) throw new Error("note textarea not found");
      return el;
    })) as HTMLTextAreaElement;
    await user.type(textarea, "Bought with gift card");

    await user.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchaser_note: "Bought with gift card" }));
    });
  });

  /* ── Spreadsheet columns: per-column filters, sort, reorder ── */

  const lastListParams = () => {
    const calls = (api.purchaserListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
    return calls[calls.length - 1]?.[0] as PurchaserWishesListParams | undefined;
  };

  const headerOrder = () => screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());

  // The Family column is hidden by default (a subset of the display_id)
  // Sortable headers always show the idle ⇅ arrow, so the text content carries it.
  const defaultHeaders = ["", "ID", "Person⇅", "Type⇅", "Description⇅", "Size⇅", "Color⇅", "Purchased⇅", "Actions"];

  it("cycles column sort asc → desc → default on header click and sends sort", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, unapprovedWish]));

    renderPage();

    await screen.findByText("Coat");

    const sortButton = () => screen.getByRole("button", { name: /Sort by Description/ });

    // asc
    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("description"));
    expect(sortButton()).toHaveTextContent("↑");

    // desc
    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("-description"));
    expect(sortButton()).toHaveTextContent("↓");

    // cleared → back to the grouped-by-family default (idle double arrow)
    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBeUndefined());
    expect(sortButton()).toHaveTextContent("⇅");

    // The ID header is draggable but not sortable
    expect(screen.queryByRole("button", { name: "Sort by ID" })).not.toBeInTheDocument();
  });

  it("renders per-column filter inputs without a Family filter or sort", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, unapprovedWish]));

    renderPage();

    await screen.findByText("Coat");

    // Text inputs for the visible text-searchable columns
    expect(screen.getByLabelText("Filter by Person")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Description")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Size")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Color")).toBeInTheDocument();

    // From/to date pair for the visible Purchased column
    expect(screen.getByLabelText("Purchased from")).toBeInTheDocument();
    expect(screen.getByLabelText("Purchased to")).toBeInTheDocument();

    // The family column is presentational only (no family PII) — hidden by
    // default, and a plain header with no filter input or sort button when
    // revealed via Table settings
    expect(screen.queryByRole("columnheader", { name: "Family" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    await user.click(screen.getByLabelText("Family"));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.getByRole("columnheader", { name: "Family" })).toBeInTheDocument());
    expect(screen.queryByLabelText("Filter by Family")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sort by Family" })).not.toBeInTheDocument();

    // No input for the non-searchable ID or sort-only Type column
    expect(screen.queryByLabelText("Filter by ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Type")).not.toBeInTheDocument();
  });

  it("sends debounced per-column filter values to the list endpoint", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish]));

      renderPage();

      await screen.findByText("Coat");

      await user.type(screen.getByLabelText("Filter by Size"), "S");
      await user.type(screen.getByLabelText("Filter by Description"), "coat");

      await waitFor(() => {
        expect(api.purchaserListWishes).toHaveBeenCalledWith(expect.objectContaining({ size: "S", description: "coat" }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("drag reorders columns, persists to localStorage, and survives remount", async () => {
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, unapprovedWish]));

    const view = renderPage();
    await screen.findByText("Coat");
    expect(headerOrder()).toEqual(defaultHeaders);

    const color = screen.getByRole("columnheader", { name: "Color" });
    const size = screen.getByRole("columnheader", { name: "Size" });
    size.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, bottom: 0, right: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    // jsdom drag events carry no clientX; the component treats that as the
    // left edge, so the column drops before the target.
    fireEvent.dragStart(color, { dataTransfer: { setData: () => {} } });
    fireEvent.dragOver(size, { dataTransfer: { setData: () => {} } });
    fireEvent.drop(size, { dataTransfer: { setData: () => {} } });

    expect(headerOrder()).toEqual(["", "ID", "Person⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅", "Actions"]);
    // The full registry (hidden columns included) in the default order with
    // Color moved before Size
    expect(JSON.parse(localStorage.getItem("kim:columnOrder:purchaserAssignedGifts")!)).toEqual([
      "display_id",
      "person_given_name",
      "person_role",
      "person_age",
      "person_note",
      "family_display_id",
      "family_bio",
      "family_cash_only",
      "family_wish_approval_status",
      "referrer_pickup_window",
      "type",
      "description",
      "color",
      "size",
      "purchased_at",
      "printed_at",
      "created_at",
      "purchased_where",
      "received_at",
      "purchaser_note",
    ]);

    // The order survives remount (same localStorage)
    view.unmount();
    cleanup();
    renderPage();
    await screen.findByText("Coat");
    expect(headerOrder()).toEqual(["", "ID", "Person⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅", "Actions"]);
  });

  it("offers the non-PII context columns and never offers family PII", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, unapprovedWish]));

    renderPage();
    await screen.findByText("Coat");

    // Table settings offers the non-PII context columns…
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    for (const label of ["Role", "Age", "Person Note", "Bio", "Cash Only", "Family Approval", "Pickup Window", "Created"]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    // …and never family PII, referrer identity, or the assignee (always self)
    for (const label of ["Contact", "Phone", "Address", "Referrer", "Referrer Phone", "Referrer Notes", "Assigned To"]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    for (const label of ["Role", "Age", "Person Note", "Bio", "Cash Only", "Family Approval", "Pickup Window", "Created"]) {
      await user.click(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole("button", { name: "Apply" }));

    // The new columns render from the non-PII response fields; the family
    // wish row (null person context) shows placeholders
    await waitFor(() => expect(screen.getByRole("columnheader", { name: "Role" })).toBeInTheDocument());
    const row1 = screen.getByRole("row", { name: /Coat/ });
    expect(within(row1).getByText("Daughter")).toBeInTheDocument();
    expect(within(row1).getByText("8")).toBeInTheDocument();
    expect(within(row1).getByText("Likes blue")).toBeInTheDocument();
    expect(within(row1).getByText("A family that loves board games")).toBeInTheDocument();
    expect(within(row1).getByRole("img", { name: "Cash only" })).toBeInTheDocument();
    expect(within(row1).getByText(new Date("2026-06-01T09:00:00Z").toLocaleDateString())).toBeInTheDocument();
    expect(within(row1).getByText("Fully approved")).toBeInTheDocument();
    const row2 = screen.getByRole("row", { name: /LEGO/ });
    expect(within(row2).getByText("Entering wishes")).toBeInTheDocument();
    // The null person fields render as placeholders
    expect(within(row2).getAllByText("—").length).toBeGreaterThan(0);

    // The self-service endpoint has no `columns` param — it is never sent
    expect(((lastListParams() ?? {}) as Record<string, unknown>).columns).toBeUndefined();
  });

  it("prints a single wish card from the row menu", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish]));

    renderWithPrintRoute();

    await user.click(await screen.findByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Print wish card" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/purchaser/wish-cards?wish_ids=1");
  });

  it("prints wish cards for the checkbox selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish, unapprovedWish]));

    renderWithPrintRoute();
    await screen.findByText("Coat");

    expect(screen.getByRole("button", { name: "Print wish cards (0)" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Select wish for Alice" }));
    await user.click(screen.getByRole("checkbox", { name: "Select wish for Family" }));

    await user.click(screen.getByRole("button", { name: "Print wish cards (2)" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/purchaser/wish-cards?wish_ids=1,2");
  });

  it("Print all assigned navigates to the sheet with no selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "purchaserListWishes").mockResolvedValue(listResponse([adminLockedWish]));

    renderWithPrintRoute();
    await screen.findByText("Coat");

    await user.click(screen.getByRole("button", { name: "Print all assigned" }));
    expect(screen.getByTestId("location").textContent).toBe("/purchaser/wish-cards");
  });
});
