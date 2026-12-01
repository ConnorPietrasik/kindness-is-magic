import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth } from "../lib/queryKeys";
import { headerUser } from "../test/fixtures";
import type { AdminWishesListParams, UserDropdownItem, WishDetail, WishListResponse, WishListSummary } from "../types";
import AdminWishes from "./AdminWishes";

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const mockWish1: WishListSummary = {
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Winter jacket",
  size: "M",
  color: "Red",
  person_id: 10,
  person_given_name: "Alice",
  person_role: "daughter",
  person_age: 9,
  person_note: "Loves red jackets",
  family_id: 5,
  family_name: "The Johnsons",
  family_contact_name: "Carol Johnson",
  family_phone_number: "555-0101",
  family_address: "12 Maple Street",
  family_verification_status: "verified",
  referrer_pickup_window: "2025-12-24T17:00:00Z",
  family_bio: null,
  family_referrer_notes: null,
  referrer_name: "Sam Referrer",
  referrer_phone_number: "555-0202",
  family_cash_only: false,
  family_sponsored: false,
  family_wish_approval_status: "fully_approved",
  assigned_to_id: null,
  assigned_to_name: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
  shoppable: false,
  created_at: "2025-11-01T09:30:00Z",
};

const mockWish2: WishListSummary = {
  id: 2,
  display_id: "2-1-2B",
  type: "fun",
  description: "LEGO set",
  size: null,
  color: null,
  person_id: 11,
  person_given_name: "Bob",
  person_role: "son",
  person_age: 12,
  person_note: null,
  family_id: 5,
  family_name: "The Johnsons",
  family_contact_name: "Carol Johnson",
  family_phone_number: "555-0101",
  family_address: "12 Maple Street",
  family_verification_status: "verified",
  referrer_pickup_window: "2025-12-24T17:00:00Z",
  family_bio: null,
  family_referrer_notes: null,
  referrer_name: "Sam Referrer",
  referrer_phone_number: "555-0202",
  family_cash_only: false,
  family_sponsored: true,
  family_wish_approval_status: "fully_approved",
  assigned_to_id: 3,
  assigned_to_name: "Jane Admin",
  purchased_at: "2025-12-01T10:00:00Z",
  purchased_where: "Target",
  received_at: "2025-12-20T00:00:00Z",
  purchaser_note: "Got a great deal",
  printed_at: null,
  shoppable: true,
  created_at: "2025-11-02T10:00:00Z",
};

const mockFamilyWish: WishListSummary = {
  id: 3,
  display_id: "2-1-F",
  type: "family",
  description: "A weekend at the beach",
  size: null,
  color: null,
  person_id: null,
  person_given_name: null,
  person_role: null,
  person_age: null,
  person_note: null,
  family_id: 5,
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
  assigned_to_id: null,
  assigned_to_name: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
  shoppable: false,
  created_at: "2025-11-03T08:00:00Z",
};

const mockWishListResponse: WishListResponse = {
  wishes: [mockWish1, mockWish2],
  total: 2,
  page: 1,
  page_size: 20,
  total_pages: 1,
};

const mockWishDetail: WishDetail = {
  id: 1,
  display_id: "2-1-1A",
  type: "practical",
  description: "Winter jacket",
  size: "M",
  color: "Red",
  assigned_to_id: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
  deleted_at: null,
  person_id: 10,
  person_given_name: "Alice",
  person_family_name: "The Johnsons",
  shoppable: false,
};

const mockUser: UserDropdownItem = {
  id: 3,
  display_name: "Jane Admin",
};

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (ui: React.ReactElement, path = "/admin/wishes") => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>{ui}</AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/** Renders Manage Wishes and the wish-card sheet route (as a location probe),
    so print navigation is asserted on the resulting URL. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

const wrapWithPrintRoute = () => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/wishes"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <Routes>
              <Route path="/admin/wishes" element={<AdminWishes />} />
              <Route path="/admin/wishes/wish-cards" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("AdminWishes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    cleanup();
  });

  it("renders loading state initially", () => {
    vi.spyOn(api, "adminListWishes").mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([]);

    wrap(<AdminWishes />);
    expect(document.querySelector("svg.animate-spin")).toBeInTheDocument();
  });

  it("renders wish list with mocked data", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("Winter jacket")).toBeInTheDocument();
    expect(screen.getByText("LEGO set")).toBeInTheDocument();

    // ID column (visible by default) shows each wish's display_id
    expect(screen.getByRole("columnheader", { name: "ID" })).toBeInTheDocument();
    expect(screen.getByText("2-1-1A")).toBeInTheDocument();
    expect(screen.getByText("2-1-2B")).toBeInTheDocument();
  });

  it("renders Family for family wish rows (null person) and offers the Family filter option", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockFamilyWish],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("A weekend at the beach")).toBeInTheDocument();
    });

    // Person cell renders "Family" (family wishes have no person)
    const row = screen.getByText("A weekend at the beach").closest("tr");
    expect(row).not.toBeNull();
    expect(row).toHaveTextContent("Family");

    // Type badge shows the family type
    expect(screen.getByText("family")).toBeInTheDocument();

    // Family wish row shows its display_id
    expect(screen.getByText("2-1-F")).toBeInTheDocument();

    // Type filter offers a Family option
    expect(screen.getByRole("option", { name: "Family" })).toBeInTheDocument();

    // No null/undefined leaks in the row
    expect(screen.queryByText("undefined")).not.toBeInTheDocument();
    expect(screen.queryByText("null")).not.toBeInTheDocument();
  });

  it("hides the Color column by default (the default set already fills the wide table)", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Color is hidden by default — no header and no value cell
    expect(screen.queryByRole("columnheader", { name: "Color" })).not.toBeInTheDocument();
    expect(screen.queryByText("Red")).not.toBeInTheDocument();
  });

  it("renders the Color column with values and dash for null when enabled", async () => {
    localStorage.setItem(
      "kim:columns:adminWishes",
      JSON.stringify([
        "display_id",
        "person_given_name",
        "family_name",
        "type",
        "description",
        "size",
        "color",
        "assigned_to",
        "purchased_at",
      ])
    );
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByRole("columnheader", { name: "Color" })).toBeInTheDocument();
    expect(screen.getByText("Red")).toBeInTheDocument();
  });

  it("edit form round-trips color", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    // Color is pre-filled from the wish detail
    const colorInput = screen.getByLabelText("Color");
    expect(colorInput).toHaveValue("Red");

    // Change color and save
    await user.clear(colorInput);
    await user.type(colorInput, "Blue");
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalledWith(1, expect.objectContaining({ color: "Blue" }));
    });
  });

  it("clears color by sending empty string sentinel", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    await user.clear(screen.getByLabelText("Color"));
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    expect(callArgs[1]).toHaveProperty("color", "");
  });

  it("shows empty state when no wishes found", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("No wishes found.")).toBeInTheDocument();
    });
  });

  it("renders filter controls", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByText("All assignees")).toBeInTheDocument();
    expect(screen.getByText("All statuses")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search everything…")).toBeInTheDocument();
  });

  it("shows purchase status for purchased wishes", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Purchased wish shows checkmark
    expect(screen.getByText(/✓/)).toBeInTheDocument();
  });

  it("shows Unmark purchased instead of Mark purchased on purchased rows", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Bob's wish is already purchased — his row offers the undo button instead
    // of the mark button (Alice's unpurchased row keeps "Mark purchased")
    const bobRow = screen.getAllByRole("row").find((row) => row.textContent?.includes("Bob"));
    expect(bobRow).toBeDefined();
    expect(within(bobRow!).queryByRole("button", { name: "Unmark purchased" })).toBeInTheDocument();
    expect(within(bobRow!).queryByRole("button", { name: "Mark purchased" })).not.toBeInTheDocument();
  });

  it("edit flow opens form and calls update mutation", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Click edit on first wish
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    // Wait for edit form to appear
    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    // Form should have pre-filled values
    expect(screen.getByDisplayValue("practical")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Winter jacket")).toBeInTheDocument();

    // Change description and save
    const descInput = screen.getByDisplayValue("Winter jacket");
    await user.clear(descInput);
    await user.type(descInput, "Coat");
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
  });

  it("mark-purchased dialog opens and calls mutation", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Click Mark purchased button — use getAllByText and pick the first one
    const markPurchasedButtons = screen.getAllByText("Mark purchased");
    // Alice's wish (first row) is unpurchased — its button should be enabled
    expect(markPurchasedButtons.length).toBeGreaterThanOrEqual(1);
    await user.click(markPurchasedButtons[0]!);

    // Dialog should open
    await waitFor(() => {
      expect(screen.getByText(/Mark wish for/)).toBeInTheDocument();
    });

    // Fill in purchased where and submit
    const purchasedWhereInput = screen.getByLabelText("Purchased Where");
    await user.type(purchasedWhereInput, "Amazon");
    // Click the submit button inside the dialog (look within the dialog container)
    const dialog = document.querySelector(".fixed.inset-0.z-50");
    expect(dialog).not.toBeNull();
    const submitBtn = dialog?.querySelector("button") as HTMLButtonElement | null;
    expect(submitBtn).not.toBeNull();
    await user.click(submitBtn!);

    await waitFor(() => {
      expect(api.adminMarkPurchased).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "Amazon" }));
    });
  });

  it("mark-purchased dialog shows an error with retry when the detail fetch fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish")
      .mockRejectedValueOnce({ response: { data: { detail: "Wish not found" } } })
      .mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const markPurchasedButtons = screen.getAllByText("Mark purchased");
    await user.click(markPurchasedButtons[0]!);

    // The dialog stays open and shows the fetch failure instead of the form
    await screen.findByText("Wish not found");
    expect(screen.queryByLabelText("Purchased Where")).not.toBeInTheDocument();

    // Retry re-fetches the detail and the form appears
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByLabelText("Purchased Where");
  });

  it("unmark-purchased confirms and calls the mutation", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const unmarkSpy = vi.spyOn(api, "adminUnmarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Bob's row is purchased — its button is the undo ("Mark purchased" is
    // gone from that row; Alice's unpurchased row still offers it)
    await user.click(screen.getByRole("button", { name: "Unmark purchased" }));

    // Confirmation dialog opens; cancelling does not call the API
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Unmark this wish as purchased?")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(unmarkSpy).not.toHaveBeenCalled();

    // Reopening and confirming calls the API with the row's wish id
    await user.click(screen.getByRole("button", { name: "Unmark purchased" }));
    const reopened = await screen.findByRole("alertdialog");
    await user.click(within(reopened).getByRole("button", { name: "Yes, unmark" }));

    await waitFor(() => {
      expect(unmarkSpy).toHaveBeenCalledWith(2);
    });
  });

  it("unassigns a wish from the row menu", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const unassignSpy = vi.spyOn(api, "adminBatchAssignWishes").mockResolvedValue({ assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Bob's wish is assigned — the row menu offers the quick unassign
    const bobRow = screen.getAllByRole("row").find((row) => row.textContent?.includes("Bob"));
    expect(bobRow).toBeDefined();
    await user.click(within(bobRow!).getByRole("button", { name: "More actions" }));
    await user.click(within(bobRow!).getByRole("menuitem", { name: "Unassign" }));

    // 0 is the backend's clear-FK sentinel — the batch endpoint unassigns
    await waitFor(() => {
      expect(unassignSpy).toHaveBeenCalledWith({ wish_ids: [2], assigned_to_id: 0 });
    });
  });

  it("batch assign dialog opens with selected wishes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminBatchAssignWishes").mockResolvedValue({ assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Select first wish checkbox
    const checkboxes = screen.getAllByRole("checkbox");
    const firstRowCheckbox = checkboxes.find((cb) => cb.getAttribute("aria-label")?.startsWith("Select wish"));
    if (firstRowCheckbox) {
      await user.click(firstRowCheckbox);
    }

    // Batch assign button should show count
    expect(screen.getByRole("button", { name: "Batch assign (1)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Batch assign (1)" }));

    // Dialog should open — text is "Assign <strong>1 wish</strong>" so match the strong text
    await waitFor(() => {
      expect(screen.getByText("1 wish")).toBeInTheDocument();
    });
  });

  it("select all checkbox toggles all rows", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Click select all
    const selectAllCheckbox = screen.getByLabelText("Select all wishes on this page");
    await user.click(selectAllCheckbox);

    // Batch assign should show count of all wishes
    expect(screen.getByText("Batch assign (2)")).toBeInTheDocument();

    // Click again to deselect all
    await user.click(selectAllCheckbox);
    expect(screen.getByText("Batch assign (0)")).toBeInTheDocument();
  });

  it("prints a single wish card from the row menu", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockWish1],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrapWithPrintRoute();

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Print wish card" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/wishes/wish-cards?wish_ids=1");
  });

  it("offers Mark printed / Mark unprinted in the row menu per printed_at", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockWish1, { ...mockWish2, printed_at: "2026-06-01T09:00:00Z" }],
      total: 2,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const markSpy = vi.spyOn(api, "adminMarkPrinted").mockResolvedValue(mockWishDetail);
    const unmarkSpy = vi.spyOn(api, "adminUnmarkPrinted").mockResolvedValue({ ...mockWishDetail, printed_at: null });

    wrap(<AdminWishes />);

    const jacketRow = (await screen.findByText("Winter jacket")).closest("tr");
    const legoRow = screen.getByText("LEGO set").closest("tr");
    if (!jacketRow || !legoRow) throw new Error("rows not found");

    await user.click(within(jacketRow).getByRole("button", { name: "More actions" }));
    expect(within(jacketRow).getByRole("menuitem", { name: "Mark printed" })).toBeInTheDocument();
    expect(within(jacketRow).queryByRole("menuitem", { name: "Mark unprinted" })).not.toBeInTheDocument();
    await user.click(within(jacketRow).getByRole("menuitem", { name: "Mark printed" }));
    await waitFor(() => expect(markSpy).toHaveBeenCalledWith(1));

    await user.click(within(legoRow).getByRole("button", { name: "More actions" }));
    expect(within(legoRow).getByRole("menuitem", { name: "Mark unprinted" })).toBeInTheDocument();
    expect(within(legoRow).queryByRole("menuitem", { name: "Mark printed" })).not.toBeInTheDocument();
    await user.click(within(legoRow).getByRole("menuitem", { name: "Mark unprinted" }));
    await waitFor(() => expect(unmarkSpy).toHaveBeenCalledWith(2));
  });

  it("prints wish cards for the checkbox selection", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrapWithPrintRoute();

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Print wish cards (0)" })).toBeDisabled();

    const rowCheckboxes = screen.getAllByRole("checkbox").filter((cb) => cb.getAttribute("aria-label")?.startsWith("Select wish"));
    for (const cb of rowCheckboxes) {
      await user.click(cb);
    }

    await user.click(screen.getByRole("button", { name: "Print wish cards (2)" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/wishes/wish-cards?wish_ids=1,2");
  });

  it("renders mutation errors", async () => {
    const error = new Error("API error") as { response?: { data?: { detail?: string } } };
    error.response = { data: { detail: "Validation failed" } };

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockRejectedValue(error);

    const user = userEvent.setup();
    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open edit and try to save
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(screen.getByText("Validation failed")).toBeInTheDocument();
    });
  });

  it("clears checkbox selection when assigned-to filter changes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(mockWishListResponse)
      .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Select all wishes
    const selectAllCheckbox = screen.getByLabelText("Select all wishes on this page");
    await user.click(selectAllCheckbox);
    expect(screen.getByText("Batch assign (2)")).toBeInTheDocument();

    // Change the assigned-to filter — list re-requests, selection resets
    const assignedSelect = screen.getByText("All assignees").closest("select");
    expect(assignedSelect).not.toBeNull();
    const userOption = assignedSelect!.querySelector("option[value='3']") as HTMLElement | null;
    expect(userOption).not.toBeNull();
    await user.selectOptions(assignedSelect!, userOption!);

    // Selection should be cleared after filter change
    await waitFor(() => {
      expect(screen.getByText("Batch assign (0)")).toBeInTheDocument();
    });
  });

  it("sends assigned_to_id 0 when the Unassigned filter is selected", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(mockWishListResponse)
      .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // "Unassigned" is the 0 sentinel — the backend filters on assigned_to_id IS NULL
    const assignedSelect = screen.getByLabelText("Assigned to filter");
    await user.selectOptions(assignedSelect, "0");

    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ assigned_to_id: 0 }));
    });
  });

  it("clears checkbox selection when search query changes", async () => {
    const user = userEvent.setup();
    // Auto-advance time so debounce fires quickly without freezing waitFor/userEvent
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "adminListWishes")
        .mockResolvedValueOnce(mockWishListResponse)
        .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      // Select all wishes
      const selectAllCheckbox = screen.getByLabelText("Select all wishes on this page");
      await user.click(selectAllCheckbox);
      expect(screen.getByText("Batch assign (2)")).toBeInTheDocument();

      // Change search — debounce fires after 1000ms (accelerated by shouldAdvanceTime)
      const searchInput = screen.getByPlaceholderText("Search everything…");
      await user.type(searchInput, "test");

      // Wait for debounce + refetch to settle
      await waitFor(() => {
        expect(screen.getByText("Batch assign (0)")).toBeInTheDocument();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears purchaser_note by sending empty string sentinel", async () => {
    const user = userEvent.setup();

    // Wish detail with existing purchaser_note
    const wishWithNote: WishDetail = {
      ...mockWishDetail,
      purchaser_note: "Existing note",
      purchased_where: "Target",
    };

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(wishWithNote);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(wishWithNote);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open edit form
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    // Clear purchaser_note textarea
    const noteTextarea = screen.getByDisplayValue("Existing note");
    await user.clear(noteTextarea);

    // Save
    await user.click(screen.getByText("Update"));

    // Verify the update was called with empty string (sentinel for clearing)
    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    expect(callArgs[1]).toHaveProperty("purchaser_note", "");
  });

  it("clears assigned_to_id by sending 0 sentinel", async () => {
    const user = userEvent.setup();

    // Wish detail with existing assignment
    const wishAssigned: WishDetail = {
      ...mockWishDetail,
      assigned_to_id: 3,
    };

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(wishAssigned);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(wishAssigned);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open edit form
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    // Select "Unassigned" from the dropdown
    const assignedSelect = screen.getByLabelText("Assigned To");
    await user.selectOptions(assignedSelect, assignedSelect.querySelector("option[value='']")!);

    // Save
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    // 0 is the backend sentinel for clearing FK to NULL
    expect(callArgs[1]).toHaveProperty("assigned_to_id", 0);
  });

  it("does not send unchanged fields in update payload", async () => {
    const user = userEvent.setup();

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open edit and save without changes
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    // Payload should have no changed fields (normalizeUpdatePayload omits unchanged keys)
    const payload = callArgs[1] as Record<string, unknown>;
    expect(payload.description).toBeUndefined();
    expect(payload.type).toBeUndefined();
    expect(payload.size).toBeUndefined();
    expect(payload.color).toBeUndefined();
  });

  it("mark-purchased dialog sends correct payload with optional fields", async () => {
    const user = userEvent.setup();

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open mark-purchased dialog
    const markPurchasedButtons = screen.getAllByText("Mark purchased");
    await user.click(markPurchasedButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Mark wish for/)).toBeInTheDocument();
    });

    // Fill all fields
    const purchasedWhereInput = screen.getByLabelText("Purchased Where");
    await user.type(purchasedWhereInput, "Amazon");

    // Find the purchaser note textarea and type into it
    const textareas = screen.getAllByRole("textbox");
    const noteTextarea = textareas.find((ta) => ta.getAttribute("maxlength") === "400");
    if (noteTextarea) {
      await user.type(noteTextarea, "Great deal");
    }

    // Submit
    const dialog = document.querySelector(".fixed.inset-0.z-50");
    expect(dialog).not.toBeNull();
    const buttons = Array.from(dialog!.querySelectorAll("button"));
    const submitBtn = buttons.find((b) => b.textContent?.includes("Mark purchased"));
    expect(submitBtn).not.toBeNull();
    await user.click(submitBtn!);

    await waitFor(() => {
      expect(api.adminMarkPurchased).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          purchased_where: "Amazon",
          purchaser_note: "Great deal",
        })
      );
    });
  });

  /* ── Spreadsheet view: columns, per-column search, header sorting ── */

  it("keeps deep owner columns hidden by default and offers them in ColumnToggle", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Deep columns are hidden by default
    expect(screen.queryByRole("button", { name: "Sort by Role" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sort by Referrer" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sort by Created" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Person Note")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Referrer Notes")).not.toBeInTheDocument();

    // …but available in the ColumnToggle popover
    await user.click(screen.getByRole("button", { name: "Toggle columns" }));
    expect(screen.getByLabelText("Role")).toBeInTheDocument();
    expect(screen.getByLabelText("Referrer")).toBeInTheDocument();
    expect(screen.getByLabelText("Created")).toBeInTheDocument();
    expect(screen.getByLabelText("Referrer Notes")).toBeInTheDocument();

    // Enabling one renders its header and cells
    await user.click(screen.getByLabelText("Role"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sort by Role" })).toBeInTheDocument();
    });
    expect(screen.getByText("Daughter")).toBeInTheDocument();
    expect(screen.getByText("Son")).toBeInTheDocument();
  });

  it("keeps headers aligned with cells when the stored column order differs from defs order", async () => {
    // Simulate a pre-existing stored column list in a non-defs order: the old
    // default set (plus a stale "family_id" key from before the rename) with
    // columns appended by later toggles at the end.
    localStorage.setItem(
      "kim:columns:adminWishes",
      JSON.stringify([
        "display_id",
        "person_given_name",
        "family_id",
        "type",
        "description",
        "size",
        "color",
        "assigned_to",
        "purchased_at",
        "person_role",
        "person_age",
      ])
    );
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Header cell N must sit above body cell N: the Role/Age headers (grouped
    // after Person in defs order) must align with the role/age values.
    const ths = Array.from(document.querySelectorAll("thead th"));
    const tds = Array.from(screen.getByText("Winter jacket").closest("tr")!.querySelectorAll("td"));
    const roleIdx = ths.findIndex((th) => th.textContent === "Role⇅");
    const ageIdx = ths.findIndex((th) => th.textContent === "Age⇅");
    expect(roleIdx).toBeGreaterThan(1);
    expect(tds[roleIdx]).toHaveTextContent("Daughter");
    expect(tds[ageIdx]).toHaveTextContent("9");
  });

  it("renders per-column search inputs only for visible searchable columns", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Text inputs for the visible text-searchable columns
    expect(screen.getByLabelText("Filter by Person")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Family")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Description")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Size")).toBeInTheDocument();
    // Color is hidden by default, so its filter is not rendered either
    expect(screen.queryByLabelText("Filter by Color")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Filter by Assigned To")).toBeInTheDocument();

    // From/to date pair for the visible date column
    expect(screen.getByLabelText("Purchased from")).toBeInTheDocument();
    expect(screen.getByLabelText("Purchased to")).toBeInTheDocument();

    // No input for the non-searchable ID column or the sort-only Type column
    expect(screen.queryByLabelText("Filter by ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Filter by Type")).not.toBeInTheDocument();
  });

  it("drops a column's filter when the column is hidden", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      // Set a filter on the Size column
      await user.type(screen.getByLabelText("Filter by Size"), "Red");
      await waitFor(() => {
        expect(lastListParams()?.size).toBe("Red");
      });

      // Hide the Size column via the ColumnToggle popover
      await user.click(screen.getByRole("button", { name: "Toggle columns" }));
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

  it("sends a list param for each non-empty column search input", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      await user.type(screen.getByLabelText("Filter by Person"), "Ali");
      await user.type(screen.getByLabelText("Filter by Family"), "John");

      // Both non-empty entries are ANDed into the list params
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenCalledWith(expect.objectContaining({ person_given_name: "Ali", family_name: "John" }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends from/to date range params (only the set side when one is empty)", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      // from only → only purchased_at_from is sent
      await user.type(screen.getByLabelText("Purchased from"), "2025-12-01");
      await waitFor(() => {
        expect(lastListParams()?.purchased_at_from).toBe("2025-12-01");
        expect(lastListParams()?.purchased_at_to).toBeUndefined();
      });

      // to as well → both are sent
      await user.type(screen.getByLabelText("Purchased to"), "2025-12-31");
      await waitFor(() => {
        expect(lastListParams()?.purchased_at_from).toBe("2025-12-01");
        expect(lastListParams()?.purchased_at_to).toBe("2025-12-31");
      });

      // Clearing one side drops just that param
      await user.clear(screen.getByLabelText("Purchased to"));
      await waitFor(() => {
        expect(lastListParams()?.purchased_at_from).toBe("2025-12-01");
        expect(lastListParams()?.purchased_at_to).toBeUndefined();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cycles column sort asc → desc → default on header click", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Sort by Description/ });
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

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

    // The ID header is not sortable
    expect(screen.queryByRole("button", { name: "Sort by ID" })).not.toBeInTheDocument();
  });

  it("keeps Cash Only and Family Approval hidden by default, offers them in ColumnToggle", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, family_cash_only: true }, mockFamilyWish],
      total: 2,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Hidden by default
    expect(screen.queryByRole("button", { name: "Sort by Cash Only" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sort by Family Approval" })).not.toBeInTheDocument();

    // …but available in the ColumnToggle popover
    await user.click(screen.getByRole("button", { name: "Toggle columns" }));
    await user.click(screen.getByLabelText("Cash Only"));
    await user.click(screen.getByLabelText("Family Approval"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sort by Cash Only" })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Sort by Family Approval" })).toBeInTheDocument();

    // Johnsons row: cash-only families get a green checkmark (like the family
    // list); fully approved — the badge label shows once in the row plus once
    // in the approval filter's options
    const cashOnlyRow = screen.getByText("Winter jacket").closest("tr");
    expect(cashOnlyRow).toContainElement(screen.getByRole("img", { name: "Cash only" }));
    expect(screen.getAllByText("Fully approved")).toHaveLength(2);

    // Family wish row (no owner family data): both cells fall back to a dash
    const familyWishRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyWishRow).not.toHaveTextContent("Fully approved");
    expect(familyWishRow).not.toContainElement(screen.getByRole("img", { name: "Cash only" }));

    // Both new headers sort via the standard asc → desc cycle
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };
    const cashOnlyHeader = () => screen.getByRole("button", { name: /Sort by Cash Only/ });
    await user.click(cashOnlyHeader());
    await waitFor(() => expect(lastListParams()?.sort).toBe("family_cash_only"));
    await user.click(cashOnlyHeader());
    await waitFor(() => expect(lastListParams()?.sort).toBe("-family_cash_only"));
  });

  it("sends family approval and cash-only filter params from the selects", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

    // Defaults are not sent
    expect(lastListParams()?.family_wish_approval_status).toBeUndefined();
    expect(lastListParams()?.family_cash_only).toBeUndefined();

    // The select options carry the approval workflow labels; the status value
    // goes on the wire
    await user.selectOptions(screen.getByLabelText("Family approval filter"), "waiting_admin");
    await waitFor(() => expect(lastListParams()?.family_wish_approval_status).toBe("waiting_admin"));

    await user.selectOptions(screen.getByLabelText("Cash only filter"), "false");
    await waitFor(() => expect(lastListParams()?.family_cash_only).toBe(false));

    // Back to defaults drops both params
    await user.selectOptions(screen.getByLabelText("Family approval filter"), "");
    await user.selectOptions(screen.getByLabelText("Cash only filter"), "all");
    await waitFor(() => {
      expect(lastListParams()?.family_wish_approval_status).toBeUndefined();
      expect(lastListParams()?.family_cash_only).toBeUndefined();
    });
  });

  it("hides sponsored families' wishes by default; the Sponsored column is hidden by default too", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // The checkbox is unchecked by default and the list requests only
    // unsponsored wishes
    const showSponsored = screen.getByRole("checkbox", { name: "Show sponsored" });
    expect(showSponsored).not.toBeChecked();
    expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored: false }));

    // The Sponsored column itself is hidden by default (new column)…
    expect(screen.queryByRole("button", { name: "Sort by Sponsored" })).not.toBeInTheDocument();

    // …but available in the ColumnToggle popover; enabling it renders the
    // marker on the sponsored row (Bob's) and a dash on the other
    await user.click(screen.getByRole("button", { name: "Toggle columns" }));
    await user.click(screen.getByLabelText("Sponsored"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sort by Sponsored" })).toBeInTheDocument();
    });
    expect(screen.getByRole("img", { name: "Sponsored" })).toBeInTheDocument();
  });

  it("toggling Show sponsored lifts and restores the sponsored filter", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("checkbox", { name: "Show sponsored" }));
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored: undefined }));
    });

    await user.click(screen.getByRole("checkbox", { name: "Show sponsored" }));
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored: false }));
    });
  });

  it("renders the family cell from the server-provided name (fallback to Family #id)", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockWish1, mockFamilyWish],
      total: 2,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Server-provided family name (mockFamilyWish sends family_name: null)
    const aliceRow = screen.getByText("Winter jacket").closest("tr");
    expect(aliceRow).toHaveTextContent("The Johnsons");
    const familyWishRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyWishRow).toHaveTextContent("Family #5");
  });

  describe("persisted view state", () => {
    it("drops a stale assigned-to filter once the user dropdown loads (soft-deleted user)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      // mockUser is id 3 — 4242 is gone (soft-deleted)
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ assignedTo: 4242 }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The stale ID is no longer sent and the select shows no phantom selection
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ assigned_to_id: undefined }));
      });
      expect(screen.getByLabelText("Assigned to filter")).toHaveValue("");
    });

    it("keeps a valid saved assigned-to filter", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ assignedTo: mockUser.id }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ assigned_to_id: mockUser.id }));
      });
      expect(screen.getByLabelText("Assigned to filter")).toHaveValue(String(mockUser.id));
    });

    it("keeps a saved Unassigned filter — 0 is a sentinel, not a stale user id", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ assignedTo: 0 }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ assigned_to_id: 0 }));
      });
      expect(screen.getByLabelText("Assigned to filter")).toHaveValue("0");
    });

    it("keeps a saved assigned-to filter when the user dropdown fetch fails (an error is not evidence the user is gone)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockRejectedValue(new Error("boom"));
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ assignedTo: mockUser.id }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The saved filter survives the failed dropdown load
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ assigned_to_id: mockUser.id }));
      });
    });

    it("keeps a saved Show-sponsored view (sponsored wishes stay visible)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ showSponsored: true }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      expect(screen.getByRole("checkbox", { name: "Show sponsored" })).toBeChecked();
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored: undefined }));
      });
    });
  });

  it("keeps the Shoppable column hidden by default and renders the cart marker when enabled", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Hidden by default
    expect(screen.queryByRole("button", { name: "Sort by Shoppable" })).not.toBeInTheDocument();

    // …but available in the ColumnToggle popover
    await user.click(screen.getByRole("button", { name: "Toggle columns" }));
    await user.click(screen.getByLabelText("Shoppable"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sort by Shoppable" })).toBeInTheDocument();
    });

    // The shoppable row (LEGO set) gets the cart marker; the plain row doesn't
    const shoppableRow = screen.getByText("LEGO set").closest("tr");
    expect(shoppableRow).toContainElement(screen.getByRole("img", { name: "Shoppable" }));
    const plainRow = screen.getByText("Winter jacket").closest("tr");
    expect(plainRow).not.toContainElement(screen.getByRole("img", { name: "Shoppable" }));

    // The header sorts via the standard asc → desc cycle
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };
    const shoppableHeader = () => screen.getByRole("button", { name: /Sort by Shoppable/ });
    await user.click(shoppableHeader());
    await waitFor(() => expect(lastListParams()?.sort).toBe("shoppable"));
    await user.click(shoppableHeader());
    await waitFor(() => expect(lastListParams()?.sort).toBe("-shoppable"));
  });

  it("sends the shoppable filter param from the select", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

    // Default is not sent
    expect(lastListParams()?.shoppable).toBeUndefined();

    await user.selectOptions(screen.getByLabelText("Shoppable filter"), "true");
    await waitFor(() => expect(lastListParams()?.shoppable).toBe(true));

    await user.selectOptions(screen.getByLabelText("Shoppable filter"), "false");
    await waitFor(() => expect(lastListParams()?.shoppable).toBe(false));

    // Back to default drops the param
    await user.selectOptions(screen.getByLabelText("Shoppable filter"), "all");
    await waitFor(() => expect(lastListParams()?.shoppable).toBeUndefined());
  });

  it("edit form toggles shoppable and omits it from the payload when unchanged", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    // Unchecked (the detail's shoppable is false). The checkbox's accessible
    // name carries the internal-use hint; scope to role to avoid the
    // "Shoppable filter" select.
    const shoppableCheckbox = screen.getByRole("checkbox", { name: /Shoppable/ });
    expect(shoppableCheckbox).not.toBeChecked();

    // Save an unrelated change — unchanged shoppable stays out of the payload
    await user.clear(screen.getByLabelText("Color"));
    await user.type(screen.getByLabelText("Color"), "Blue");
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalledWith(1, expect.objectContaining({ color: "Blue" }));
    });
    const unchangedCall = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    expect(unchangedCall[1]).not.toHaveProperty("shoppable");

    // The form closes on save — reopen and toggle the checkbox (fresh query —
    // the input is re-created on reopen)
    await waitFor(() => {
      expect(screen.queryByText("Edit Wish")).not.toBeInTheDocument();
    });
    await user.click(screen.getAllByText("Edit")[0]!);
    const reopenedCheckbox = () => screen.getByRole("checkbox", { name: /Shoppable/ });
    await waitFor(() => {
      expect(reopenedCheckbox()).toBeInTheDocument();
    });
    expect(reopenedCheckbox()).not.toBeChecked();

    await user.click(reopenedCheckbox());
    await user.click(screen.getByText("Update"));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalledWith(1, expect.objectContaining({ shoppable: true }));
    });
  });
});
