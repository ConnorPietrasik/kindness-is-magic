import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssignedGiftsListParams } from "../components/AssignedGifts";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import type { User, WishDetail, WishListResponse, WishListSummary } from "../types";
import AdminAssignedGifts from "./AdminAssignedGifts";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const mockAdminUser: User = {
  id: 42,
  email: "admin@example.com",
  role: "admin",
  display_name: "Admin",
  referrer_id: null,
  family_id: null,
  created_at: "2025-01-01T00:00:00Z",
};

const wishBase = {
  person_role: null,
  person_age: null,
  person_note: null,
  family_name: null,
  family_contact_name: null,
  family_phone_number: null,
  family_address: null,
  family_verification_status: null,
  referrer_pickup_window: null,
  family_bio: null,
  family_referrer_notes: null,
  family_cash_only: null,
  family_sponsored: null,
  family_wish_approval_status: null,
  referrer_name: null,
  referrer_phone_number: null,
  created_at: null,
  assigned_to_id: 42,
  assigned_to_name: "Admin",
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
};

const personWish: WishListSummary = {
  ...wishBase,
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Coat",
  size: "S",
  color: "Blue",
  person_id: 1,
  person_given_name: "Alice",
  person_role: "daughter",
  person_age: 8,
  person_note: "Likes blue",
  family_id: 5,
  family_name: "The Johnsons",
  family_contact_name: "Jane",
  family_phone_number: "555-0100",
  family_address: "1 Elm St",
  family_bio: "Board-game fans",
  family_referrer_notes: "Call before 5",
  family_cash_only: true,
  family_wish_approval_status: "fully_approved",
  referrer_name: "Hope Center",
  referrer_phone_number: "555-0200",
  referrer_pickup_window: "2026-06-01T09:00:00Z",
  created_at: "2026-01-15T10:30:00Z",
};

const familyWish: WishListSummary = {
  ...wishBase,
  id: 2,
  display_id: "2-2-F",
  type: "fun",
  description: "LEGO",
  size: null,
  color: null,
  person_id: null,
  person_given_name: null,
  family_id: 6,
};

const mockWishDetail: WishDetail = {
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Coat",
  size: "S",
  color: "Blue",
  assigned_to_id: 42,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
  person_id: 1,
  person_given_name: "Alice",
  person_family_name: "The Johnsons",
};

function listResponse(wishes: WishListSummary[]): WishListResponse {
  return { wishes, total: wishes.length, page: 1, page_size: 50, total_pages: 1 };
}

function renderPage() {
  vi.spyOn(api, "fetchCurrentUser").mockResolvedValue(mockAdminUser);
  vi.spyOn(api, "adminGetFamiliesDropdown").mockResolvedValue([
    { id: 5, family_name: "The Johnsons" },
    { id: 6, family_name: "The Smiths" },
  ]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={["/admin/assigned-gifts"]}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ToastContainer>
            <AdminAssignedGifts />
          </ToastContainer>
        </AuthProvider>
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
  vi.spyOn(api, "fetchCurrentUser").mockResolvedValue(mockAdminUser);
  vi.spyOn(api, "adminGetFamiliesDropdown").mockResolvedValue([
    { id: 5, family_name: "The Johnsons" },
    { id: 6, family_name: "The Smiths" },
  ]);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={["/admin/assigned-gifts"]}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ToastContainer>
            <Routes>
              <Route path="/admin/assigned-gifts" element={<AdminAssignedGifts />} />
              <Route path="/admin/assigned-wish-cards" element={<LocationProbe />} />
            </Routes>
          </ToastContainer>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("AdminAssignedGifts", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("lists wishes scoped to the current admin", async () => {
    const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Coat")).toBeInTheDocument();
    });

    expect(listSpy).toHaveBeenCalledWith(expect.objectContaining({ assigned_to_id: 42 }));
    // Person wish and family wish both render with their display ids, with
    // the referrer/family parts linking to their admin pages (admin variant)
    expect(screen.getByText("LEGO")).toBeInTheDocument();
    const personIdCell = screen.getByRole("cell", { name: "2-1-1A" });
    expect(within(personIdCell).getByRole("link", { name: "2" })).toHaveAttribute("href", "/admin/referrers/2/families");
    expect(within(personIdCell).getByRole("link", { name: "1" })).toHaveAttribute("href", "/admin/families/5/people");
    const familyIdCell = screen.getByRole("cell", { name: "2-2-F" });
    // Both segments of "2-2-F" read "2", so assert the links by position
    const familyIdLinks = within(familyIdCell).getAllByRole("link");
    expect(familyIdLinks).toHaveLength(2);
    expect(familyIdLinks[0]).toHaveAttribute("href", "/admin/referrers/2/families");
    expect(familyIdLinks[1]).toHaveAttribute("href", "/admin/families/6/people");
  });

  it("highlights received wish rows with a soft green background", async () => {
    const receivedWish: WishListSummary = {
      ...personWish,
      id: 3,
      display_id: "2-3-1A",
      description: "Hat",
      received_at: "2026-02-01",
    };
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, receivedWish]));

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

  it("links the family column to the admin family page", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Coat")).toBeInTheDocument();
    });

    const johnsonsLink = screen.getByRole("link", { name: "The Johnsons" });
    expect(johnsonsLink).toHaveAttribute("href", "/admin/families/5/people");
    const smithsLink = screen.getByRole("link", { name: "The Smiths" });
    expect(smithsLink).toHaveAttribute("href", "/admin/families/6/people");
  });

  it("refetches with the purchased filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderPage();

    await screen.findByText("Coat");
    const select = screen.getByLabelText("Purchased filter");
    await user.selectOptions(select, "true");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ purchased: "true" }));
    });
  });

  it("refetches with the printed filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderPage();

    await screen.findByText("Coat");
    const select = screen.getByLabelText("Printed filter");
    await user.selectOptions(select, "false");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ printed: "false" }));
    });
  });

  it("refetches with the received filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderPage();

    await screen.findByText("Coat");
    const select = screen.getByLabelText("Received filter");
    await user.selectOptions(select, "true");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ received: "true" }));
    });
  });

  it("marks a wish as purchased through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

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

  it("keeps bulk buttons in the bulk-actions bar and counts the selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();
    await screen.findByText("Coat");

    // At 0 selected the buttons stay visible but disabled
    expect(screen.getByText("Bulk actions")).toBeInTheDocument();
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark purchased (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Print wish cards (0)" })).toBeDisabled();

    await user.click(screen.getByLabelText("Select all wishes on this page"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark purchased (2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
    expect(screen.getByLabelText("Select all wishes on this page")).not.toBeChecked();
  });

  it("keeps the selection when the column set changes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();
    await screen.findByText("Coat");

    await user.click(screen.getByLabelText("Select all wishes on this page"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    // Showing another column changes what the list asks for, not which rows it
    // returns — the selection has to survive the trip.
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    const menu = screen.getByTestId("table-settings-menu");
    await user.click(within(menu).getByRole("checkbox", { name: "Received At" }));
    await user.click(within(menu).getByRole("button", { name: "Apply" }));

    expect(screen.getByLabelText("Select all wishes on this page")).toBeChecked();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("batch marks selected wishes through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 2, assigned_count: 0 });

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

  it("confirms before batch marking purchased over a wish that has a received date", async () => {
    const user = userEvent.setup();
    // One of the two selected rows already carries a received date, so the
    // dialog's empty picker (the clear sentinel) would wipe it
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([{ ...personWish, received_at: "2026-02-25" }, familyWish]));
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 2, assigned_count: 0 });

    renderPage();

    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark purchased (2)" }));

    // The dialog says which wishes are at risk before anyone submits
    await screen.findByText("Left empty, this clears the received date off 1 of the 2 selected wishes.");

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(batchSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, mark purchased" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1, 2], received_at: "" }));
    });
  });

  it("batch marks selected wishes printed (no dialog) and clears the selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));
    const batchSpy = vi.spyOn(api, "adminBatchMarkPrinted").mockResolvedValue({ printed_count: 2 });

    renderPage();

    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark printed (2)" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2] });
    });
    // Success toast + selection cleared
    await waitFor(() => {
      expect(screen.getByText("2 wishes marked as printed")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark printed (0)" })).toBeDisabled();
    });
  });

  it("batch marks selected wishes received through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));
    const batchSpy = vi.spyOn(api, "adminBatchMarkReceived").mockResolvedValue({ received_count: 2 });

    renderPage();

    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark received (2)" }));

    // The dialog prefills today; back-date it to confirm the value is sent
    const receivedInput = await screen.findByLabelText("Received At");
    await user.clear(receivedInput);
    await user.type(receivedInput, "2026-02-25");

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: "2026-02-25" });
    });
    // Success toast + selection cleared
    await waitFor(() => {
      expect(screen.getByText("2 wishes marked as received")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark received (0)" })).toBeDisabled();
    });
  });

  it("batch unmark-printed reports the count actually cleared", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));
    const batchSpy = vi.spyOn(api, "adminBatchUnmarkPrinted").mockResolvedValue({ unprinted_count: 1 });

    renderPage();

    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark unprinted (2)" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2] });
    });
    // Only the marked wish comes back cleared — the count is the server's
    await waitFor(() => {
      expect(screen.getByText("1 wish marked unprinted")).toBeInTheDocument();
    });
  });

  it("kebab offers Mark printed on unmarked rows and Mark unprinted on marked rows", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, { ...familyWish, printed_at: "2026-06-01T09:00:00Z" }]));
    const markSpy = vi.spyOn(api, "adminMarkPrinted").mockResolvedValue(mockWishDetail);

    renderPage();

    const coatRow = (await screen.findByText("Coat")).closest("tr");
    const legoRow = screen.getByText("LEGO").closest("tr");
    if (!coatRow || !legoRow) throw new Error("rows not found");

    // Unmarked row: Mark printed only
    await user.click(within(coatRow).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Mark printed" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Mark unprinted" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Mark printed" }));
    await waitFor(() => expect(markSpy).toHaveBeenCalledWith(1));

    // Marked row: Mark unprinted only
    await user.click(within(legoRow).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Mark unprinted" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Mark printed" })).not.toBeInTheDocument();
  });

  it("refetches with the wish type filter when changed", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderPage();

    await screen.findByText("Coat");
    await user.selectOptions(screen.getByLabelText("Gift type filter"), "family");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ wish_type: "family" }));
    });
  });

  it("clears checkbox selection when the purchased filter changes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(listResponse([personWish, familyWish]))
      // Faithful to the API: under "Purchased" only purchased wishes come back
      .mockResolvedValueOnce(listResponse([{ ...personWish, purchased_at: "2025-06-01" }]));

    renderPage();

    await screen.findByText("Coat");
    await user.click(screen.getByLabelText("Select all wishes on this page"));
    expect(screen.getByRole("button", { name: "Mark purchased (2)" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Purchased filter"), "true");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mark purchased (0)" })).toBeInTheDocument();
    });
  });

  it("refetches with the debounced search query", async () => {
    const user = userEvent.setup();
    // Auto-advance time so debounce fires quickly without freezing waitFor/userEvent
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      const listSpy = vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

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

  it("sends the changed purchaser note on save", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    const updateSpy = vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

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

  /* ── Spreadsheet columns: per-column filters, sort, reorder, visibility ── */

  const lastListParams = () => {
    const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
    return calls[calls.length - 1]?.[0] as AssignedGiftsListParams | undefined;
  };

  const headerOrder = () => screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());

  // Sortable headers always show the idle ⇅ arrow, so the text content carries it.
  const defaultHeaders = ["", "ID⇅", "Person⇅", "Family⇅", "Type⇅", "Description⇅", "Size⇅", "Color⇅", "Purchased⇅", "Actions"];

  it("cycles column sort asc → desc → default on header click and sends sort", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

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

    // The ID column sorts by the backend's display-ID hierarchy order
    expect(screen.getByRole("button", { name: "Sort by ID" })).toBeInTheDocument();
  });

  it("sorts by the ID column's display-ID order", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();

    await screen.findByText("Coat");

    // The label carries the active direction once sorted
    const sortButton = () => screen.getByRole("button", { name: /Sort by ID/ });

    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("display_id"));
    expect(sortButton()).toHaveTextContent("↑");

    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("-display_id"));
    expect(sortButton()).toHaveTextContent("↓");

    await user.click(sortButton());
    await waitFor(() => expect(lastListParams()?.sort).toBeUndefined());
    expect(sortButton()).toHaveTextContent("⇅");
  });

  it("renders per-column filter inputs only for visible searchable columns", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();

    await screen.findByText("Coat");

    // Text inputs for the visible text-searchable columns
    expect(screen.getByLabelText("Filter by Person")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Family")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Description")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Size")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Color")).toBeInTheDocument();

    // From/to date pair for the visible Purchased column
    expect(screen.getByLabelText("Purchased from")).toBeInTheDocument();
    expect(screen.getByLabelText("Purchased to")).toBeInTheDocument();

    // The ID column filters by display-ID prefix
    expect(screen.getByLabelText("Filter by ID")).toBeInTheDocument();

    // No input for the sort-only Type column, and none for the columns hidden
    // by default
    expect(screen.queryByLabelText("Filter by Type")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Purchased Where")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Received At from")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Purchaser Note")).not.toBeInTheDocument();
  });

  it("offers the full Manage Wishes column set and renders the new columns", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();
    await screen.findByText("Coat");

    // Table settings offers the same column set as Manage Wishes — every new
    // column is toggleable, the verification-status column is not
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    const newLabels = [
      "Role",
      "Age",
      "Person Note",
      "Contact",
      "Phone",
      "Address",
      "Bio",
      "Referrer Notes",
      "Cash Only",
      "Family Approval",
      "Referrer",
      "Referrer Phone",
      "Pickup Window",
      "Assigned To",
      "Created",
    ];
    for (const label of newLabels) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.queryByLabelText("Verification")).not.toBeInTheDocument();
    for (const label of newLabels) {
      await user.click(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole("button", { name: "Apply" }));

    // The new columns render from the list fields; the family-wish row
    // (null person/family context) shows placeholders
    await waitFor(() => expect(screen.getByRole("columnheader", { name: "Role" })).toBeInTheDocument());
    const row1 = screen.getByRole("row", { name: /Coat/ });
    expect(within(row1).getByText("Daughter")).toBeInTheDocument();
    expect(within(row1).getByText("8")).toBeInTheDocument();
    expect(within(row1).getByText("Likes blue")).toBeInTheDocument();
    expect(within(row1).getByText("Jane")).toBeInTheDocument();
    expect(within(row1).getByText("555-0100")).toBeInTheDocument();
    expect(within(row1).getByText("1 Elm St")).toBeInTheDocument();
    expect(within(row1).getByText("Board-game fans")).toBeInTheDocument();
    expect(within(row1).getByText("Call before 5")).toBeInTheDocument();
    expect(within(row1).getByRole("img", { name: "Cash only" })).toBeInTheDocument();
    expect(within(row1).getByText("Fully approved")).toBeInTheDocument();
    expect(within(row1).getByText("Hope Center")).toBeInTheDocument();
    expect(within(row1).getByText("555-0200")).toBeInTheDocument();
    expect(within(row1).getByText(new Date("2026-06-01T09:00:00Z").toLocaleDateString())).toBeInTheDocument();
    expect(within(row1).getByText("Admin")).toBeInTheDocument();
    const row2 = screen.getByRole("row", { name: /LEGO/ });
    expect(within(row2).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("sends a columns param that always carries the dialog prefill fields", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderPage();
    await screen.findByText("Coat");

    // Default visibility: the columns param carries the visible columns' fields, id, and
    // the mark-purchased dialog's prefill fields — even though Purchased Where,
    // Purchaser Note, and Received At are hidden columns
    const columns = lastListParams()?.columns;
    expect(columns).toBeDefined();
    for (const f of [
      "id",
      "display_id",
      "person_given_name",
      "family_name",
      "type",
      "description",
      "size",
      "color",
      "purchased_at",
      "purchased_where",
      "purchaser_note",
      "received_at",
    ]) {
      expect(columns).toContain(f);
    }
  });

  it("sends debounced per-column filter values to the list endpoint", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

      renderPage();

      await screen.findByText("Coat");

      await user.type(screen.getByLabelText("Filter by Size"), "S");
      await user.type(screen.getByLabelText("Filter by Family"), "Johnson");

      // Both non-empty entries are ANDed into the list params
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenCalledWith(expect.objectContaining({ size: "S", family_name: "Johnson" }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a column's filter when the column is hidden", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

      renderPage();

      await screen.findByText("Coat");

      await user.type(screen.getByLabelText("Filter by Size"), "S");
      await waitFor(() => expect(lastListParams()?.size).toBe("S"));

      // Hide the Size column via the ColumnToggle popover
      await user.click(screen.getByRole("button", { name: "Table settings" }));
      await user.click(screen.getByLabelText("Size"));
      await user.click(screen.getByRole("button", { name: "Apply" }));

      // The input is gone and the param stops being sent
      expect(screen.queryByLabelText("Filter by Size")).not.toBeInTheDocument();
      await waitFor(
        () => {
          expect(lastListParams()?.size).toBeUndefined();
        },
        { timeout: 3000 }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("drag reorders columns, persists to localStorage, and survives remount", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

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

    expect(headerOrder()).toEqual(["", "ID⇅", "Person⇅", "Family⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅", "Actions"]);
    // The full registry (hidden columns included) in the default order with
    // Color moved before Size
    expect(JSON.parse(localStorage.getItem("kim:columnOrder:adminAssignedGifts")!)).toEqual([
      "display_id",
      "person_given_name",
      "person_role",
      "person_age",
      "person_note",
      "family_name",
      "family_contact_name",
      "family_phone_number",
      "family_address",
      "family_bio",
      "family_referrer_notes",
      "family_cash_only",
      "family_wish_approval_status",
      "referrer_name",
      "referrer_phone_number",
      "referrer_pickup_window",
      "type",
      "description",
      "color",
      "size",
      "assigned_to",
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
    expect(headerOrder()).toEqual(["", "ID⇅", "Person⇅", "Family⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅", "Actions"]);
  });

  it("arrow-key reorder moves the focused column and persists", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderPage();

    await screen.findByText("Coat");
    expect(headerOrder()).toEqual(defaultHeaders);

    // The Purchased header's accessible name is composed from its date
    // inputs' aria-labels — locate it via the th's visible text instead.
    const purchased = screen.getAllByRole("columnheader").find((h) => h.textContent?.trim().startsWith("Purchased"));
    if (!purchased) throw new Error("Purchased column header not found");
    purchased.focus();
    await user.keyboard("{ArrowLeft}");

    // Steps one visible column at a time — Purchased lands before Color
    expect(headerOrder()).toEqual(["", "ID⇅", "Person⇅", "Family⇅", "Type⇅", "Description⇅", "Size⇅", "Purchased⇅", "Color⇅", "Actions"]);
    expect(JSON.parse(localStorage.getItem("kim:columnOrder:adminAssignedGifts")!)).toEqual([
      "display_id",
      "person_given_name",
      "person_role",
      "person_age",
      "person_note",
      "family_name",
      "family_contact_name",
      "family_phone_number",
      "family_address",
      "family_bio",
      "family_referrer_notes",
      "family_cash_only",
      "family_wish_approval_status",
      "referrer_name",
      "referrer_phone_number",
      "referrer_pickup_window",
      "type",
      "description",
      "size",
      "purchased_at",
      "color",
      "assigned_to",
      "printed_at",
      "created_at",
      "purchased_where",
      "received_at",
      "purchaser_note",
    ]);
  });

  it("ColumnToggle hides a column and the edit-row colSpan follows", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);

    renderPage();

    await user.click(await screen.findByRole("button", { name: "Edit" }));

    const getEditTd = () => document.querySelector("tbody td[colspan]") as HTMLTableCellElement | null;
    // 8 default visible columns + checkbox + actions
    await waitFor(() => expect(getEditTd()?.getAttribute("colspan")).toBe("10"));

    // Hide the Color column via the ColumnToggle popover
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    await user.click(screen.getByLabelText("Color"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(getEditTd()?.getAttribute("colspan")).toBe("9"));
  });

  it("prints wish cards for the checkbox selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish, familyWish]));

    renderWithPrintRoute();
    await screen.findByText("Coat");

    expect(screen.getByRole("button", { name: "Print wish cards (0)" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Select wish for Alice" }));
    await user.click(screen.getByRole("checkbox", { name: "Select wish for Family" }));

    await user.click(screen.getByRole("button", { name: "Print wish cards (2)" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/assigned-wish-cards?wish_ids=1,2");
  });

  it("Print all assigned navigates to the sheet with no selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(listResponse([personWish]));

    renderWithPrintRoute();
    await screen.findByText("Coat");

    await user.click(screen.getByRole("button", { name: "Print all assigned" }));
    expect(screen.getByTestId("location").textContent).toBe("/admin/assigned-wish-cards");
  });
});
