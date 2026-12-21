import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  family_sponsored: null,
  family_wish_approval_status: "fully_approved",
  assigned_to_id: null,
  assigned_to_name: null,
  purchased_at: null,
  purchased_where: null,
  received_at: null,
  purchaser_note: null,
  printed_at: null,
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
  family_sponsored: { claim_id: 42, commitment_type: "gifts" },
  family_wish_approval_status: "fully_approved",
  assigned_to_id: 3,
  assigned_to_name: "Jane Admin",
  purchased_at: "2025-12-01",
  purchased_where: "Target",
  received_at: "2025-12-20",
  purchaser_note: "Got a great deal",
  printed_at: null,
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
  person_id: 10,
  person_given_name: "Alice",
  person_family_name: "The Johnsons",
};

const mockUser: UserDropdownItem = {
  id: 3,
  display_name: "Jane Admin",
};

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Opens the mark-purchased dialog on Alice's row, fills Purchased Where and submits. */
async function submitMarkPurchased(user: ReturnType<typeof userEvent.setup>) {
  const aliceRow = screen.getByText("Alice").closest("tr")!;
  await user.click(within(aliceRow).getByRole("button", { name: "Mark purchased" }));
  await screen.findByText(/Mark wish for/);
  await user.type(screen.getByLabelText("Purchased Where"), "E2E Store");
  const buttons = screen.getAllByRole("button", { name: "Mark purchased" });
  await user.click(buttons[buttons.length - 1]!);
}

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
  beforeEach(() => {
    // Default: no sponsors for the "Sponsorship" dropdown (individual tests
    // re-spy when they need options)
    vi.spyOn(api, "adminListClaimSponsors").mockResolvedValue({ sponsors: [] });
  });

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

    // ID column (visible by default) shows each wish's display_id, with the
    // referrer/family parts linking to their admin pages
    expect(screen.getByRole("columnheader", { name: "ID" })).toBeInTheDocument();
    const wishRow1 = screen.getByText("Winter jacket").closest("tr");
    expect(wishRow1).not.toBeNull();
    expect(wishRow1).toHaveTextContent("2-1-1A");
    const wishRow2 = screen.getByText("LEGO set").closest("tr");
    expect(wishRow2).not.toBeNull();
    expect(wishRow2).toHaveTextContent("2-1-2B");
    expect(within(wishRow1!).getByRole("link", { name: "2" })).toHaveAttribute("href", "/admin/referrers/2/families");
    expect(within(wishRow1!).getByRole("link", { name: "1" })).toHaveAttribute("href", "/admin/families/5/people");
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

    // Family wish row shows its display_id, with referrer/family parts linked
    expect(row).toHaveTextContent("2-1-F");
    expect(within(row!).getByRole("link", { name: "2" })).toHaveAttribute("href", "/admin/referrers/2/families");
    expect(within(row!).getByRole("link", { name: "1" })).toHaveAttribute("href", "/admin/families/5/people");

    // Type filter offers a Family option
    expect(screen.getByRole("option", { name: "Family" })).toBeInTheDocument();

    // No null/undefined leaks in the row
    expect(screen.queryByText("undefined")).not.toBeInTheDocument();
    expect(screen.queryByText("null")).not.toBeInTheDocument();
  });

  it("marks family wish rows with a dark top border in the default grouped sort", async () => {
    // Grouped default order: the family wish leads its family block
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockFamilyWish, mockWish1, mockWish2],
      total: 3,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("A weekend at the beach")).toBeInTheDocument();
    });

    // The family wish row (first in its family block) carries the family separator
    const familyRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyRow).not.toBeNull();
    expect(familyRow).toHaveClass("border-t-2");
    expect(familyRow).toHaveClass("border-t-gray-800");

    // Person wish rows in the same block do not
    const personRow = screen.getByText("Winter jacket").closest("tr");
    expect(personRow).not.toBeNull();
    expect(personRow).not.toHaveClass("border-t-2");
    expect(personRow).not.toHaveClass("border-t-gray-800");
  });

  it("highlights received wish rows with a soft green background", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Winter jacket")).toBeInTheDocument();
    });

    // mockWish2 carries received_at; mockWish1 does not
    const receivedRow = screen.getByText("LEGO set").closest("tr");
    expect(receivedRow).not.toBeNull();
    expect(receivedRow).toHaveClass("bg-green-50");

    const unreceivedRow = screen.getByText("Winter jacket").closest("tr");
    expect(unreceivedRow).not.toBeNull();
    expect(unreceivedRow).not.toHaveClass("bg-green-50");
  });

  it("does not mark family wish rows when an explicit sort is active", async () => {
    // A persisted column sort overrides the grouped default
    localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sortField: "description" }));
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockFamilyWish, mockWish1, mockWish2],
      total: 3,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("A weekend at the beach")).toBeInTheDocument();
    });

    const familyRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyRow).not.toBeNull();
    expect(familyRow).not.toHaveClass("border-t-2");
    expect(familyRow).not.toHaveClass("border-t-gray-800");
  });

  it("keeps family separators under the ascending display_id sort (still grouped)", async () => {
    // sort=display_id keeps the grouped layout — family wish first in its block
    localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sortField: "display_id" }));
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockFamilyWish, mockWish1, mockWish2],
      total: 3,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("A weekend at the beach")).toBeInTheDocument();
    });

    const familyRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyRow).not.toBeNull();
    expect(familyRow).toHaveClass("border-t-2");
    expect(familyRow).toHaveClass("border-t-gray-800");
  });

  it("drops family separators under the descending display_id sort (family wish trails its block)", async () => {
    localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sortField: "-display_id" }));
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [mockFamilyWish, mockWish1, mockWish2],
      total: 3,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("A weekend at the beach")).toBeInTheDocument();
    });

    const familyRow = screen.getByText("A weekend at the beach").closest("tr");
    expect(familyRow).not.toBeNull();
    expect(familyRow).not.toHaveClass("border-t-2");
    expect(familyRow).not.toHaveClass("border-t-gray-800");
  });

  it("hides the Color column by default (the color is usually already in the description)", async () => {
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

  it("hides the Raw Database ID column by default and offers it in ColumnToggle", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // The database key is hidden by default — no header, and its own sort
    // affordance (the display-ID "ID" header is a separate button)
    expect(screen.queryByRole("columnheader", { name: "Raw Database ID" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sort by Raw Database ID" })).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "ID" })).toBeInTheDocument();

    // …but available in the ColumnToggle popover
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    expect(screen.getByLabelText("Raw Database ID")).toBeInTheDocument();
  });

  it("renders the Raw Database ID column with the database key and sorts by it when enabled", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "kim:columns:adminWishes",
      JSON.stringify(["display_id", "id", "person_given_name", "family_name", "type", "description", "size", "assigned_to", "purchased_at"])
    );
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Header and cell share one index — the display ID stays its own column
    const header = screen.getByRole("columnheader", { name: "Raw Database ID" });
    const headers = within(header.closest("tr")!).getAllByRole("columnheader");
    const rawIdIndex = headers.indexOf(header);
    expect(rawIdIndex).toBeGreaterThan(0);
    const row = screen.getByText("Winter jacket").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row!).getAllByRole("cell")[rawIdIndex]).toHaveTextContent("1");

    // Sorting on the column requests the backend's raw-key order
    await user.click(screen.getByRole("button", { name: "Sort by Raw Database ID" }));
    await waitFor(() => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      expect((calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined)?.sort).toBe("id");
    });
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

    expect(screen.getByRole("combobox", { name: "Assigned to filter" })).toHaveDisplayValue("All assignees");
    // "All statuses" is also the family-approval filter's blank option, so name
    // the control rather than the text
    expect(screen.getByRole("combobox", { name: "Purchased filter" })).toHaveDisplayValue("All statuses");
    expect(screen.getByRole("combobox", { name: "Printed filter" })).toHaveDisplayValue("All");
    expect(screen.getByRole("combobox", { name: "Received filter" })).toHaveDisplayValue("All");
    expect(screen.getByPlaceholderText("Search every column…")).toBeInTheDocument();
  });

  it("offers Show all wishes on the default view — sponsored families are hidden there too", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // The default view narrows the list to wishes with no gift commitment (unsponsored
    // or cash-sponsored), so the offer is there before the admin touches anything
    expect(screen.getByRole("button", { name: "Show all wishes" })).toBeInTheDocument();
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_gift_sponsored: false }));
    });

    await user.click(screen.getByRole("button", { name: "Show all wishes" }));

    expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("any");
    // Neither a sponsored flag nor a sponsor nor a type reaches the list — the
    // request asks for both sponsored and unsponsored wishes
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({
          family_sponsored: undefined,
          family_sponsored_by: undefined,
          family_sponsorship_type: undefined,
        })
      );
    });
  });

  it("hides Show all wishes once the list is already showing everything", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText("Printed filter"), "false");
    await user.click(screen.getByRole("button", { name: "Show all wishes" }));

    // The view is now the widest the list gets, so the offer is gone instead of
    // waiting in the header as a button that does nothing
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Show all wishes" })).not.toBeInTheDocument();
    });
    // "Clear filters" is still the way back to the default (unsponsored + cash only)
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("keeps Show all wishes hidden for a restored show-all view even with a sort saved", async () => {
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "any", sortField: "description" }));

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Sponsorship is already open and a sort is not a filter — nothing to widen
    expect(screen.queryByRole("button", { name: "Show all wishes" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("Show all wishes clears the other filters but keeps the sort", async () => {
    const user = userEvent.setup();
    // Auto-advance time so the 1000ms search/column-search debounce fires quickly
    // without freezing waitFor/userEvent
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem(
        "kim:listView:adminWishes:filters",
        JSON.stringify({ purchased: "true", search: "jacket", columnSearch: { description: "lego" }, sortField: "description" })
      );

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      await user.click(screen.getByRole("button", { name: "Show all wishes" }));

      // Every filter control is back at its default…
      expect(screen.getByLabelText("Purchased filter")).toHaveValue("all");
      expect(screen.getByPlaceholderText("Search every column…")).toHaveValue("");
      expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("any");
      // …while the column sort the admin picked survives. Generous timeout: the
      // cleared search/column-search only reach the params after their 1000ms
      // debounce, which must fit inside waitFor's default window.
      await waitFor(
        () => {
          expect(api.adminListWishes).toHaveBeenLastCalledWith(
            expect.objectContaining({ sort: "description", purchased: undefined, search: undefined })
          );
        },
        { timeout: 3000 }
      );
      // The per-column filter is gone outright — empty column searches are dropped
      // from the params rather than sent blank
      expect(vi.mocked(api.adminListWishes).mock.calls.slice(-1)[0]?.[0]).not.toHaveProperty("description");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends printed=false when the Not printed filter is selected", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(mockWishListResponse)
      .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const printedSelect = screen.getByLabelText("Printed filter");
    await user.selectOptions(printedSelect, "false");

    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ printed: "false" }));
    });
  });

  it("sends received=false when the Not received filter is selected", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(mockWishListResponse)
      .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const receivedSelect = screen.getByLabelText("Received filter");
    await user.selectOptions(receivedSelect, "false");

    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ received: "false" }));
    });
  });

  it("sends received=true when the Received filter is selected", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes")
      .mockResolvedValueOnce(mockWishListResponse)
      .mockResolvedValueOnce({ wishes: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const receivedSelect = screen.getByLabelText("Received filter");
    await user.selectOptions(receivedSelect, "true");

    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ received: "true" }));
    });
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
    expect((screen.getByLabelText("Type") as HTMLInputElement).value).toBe("practical");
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

  it("mark-purchased on someone else's wish offers the handover, and accepting sends the flag", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: 3 });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue({ ...mockWishDetail, assigned_to_id: headerUser.id });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/It's assigned to Jane Admin/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Yes, assign to me" }));

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "E2E Store", assign_to_self: true }));
    });
    expect(await screen.findByText("Wish marked as purchased and assigned to you")).toBeInTheDocument();
  });

  it("declining the handover still marks purchased, without the flag", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: 3 });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Leave it with Jane Admin" }));

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, {
        purchased_at: expect.any(String),
        purchased_where: "E2E Store",
        purchaser_note: "",
        received_at: "",
      });
    });
  });

  it("mark-purchased on a wish already assigned to the admin skips the offer", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: headerUser.id, assigned_to_name: headerUser.display_name }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: headerUser.id });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "E2E Store" }));
    });
    expect(screen.queryByText("Assign this wish to yourself?")).toBeNull();
  });

  it("mark-purchased on an unassigned wish claims it without asking", async () => {
    const user = userEvent.setup();
    // Unassigned is claimed outright by the backend — no offer, no flag needed
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: null, assigned_to_name: null }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: null });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue({ ...mockWishDetail, assigned_to_id: headerUser.id });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "E2E Store" }));
    });
    expect(markSpy.mock.calls[0]![1]).not.toHaveProperty("assign_to_self");
    expect(screen.queryByText("Assign this wish to yourself?")).toBeNull();
    expect(await screen.findByText("Wish marked as purchased and assigned to you")).toBeInTheDocument();
  });

  it("Escape dismisses the handover offer without recording anything", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: 3 });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    // Wait for the offer, then dismiss it with Escape
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");

    // The offer is gone, the purchase dialog underneath stays open, nothing was sent
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(markSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/Mark wish for/)).toBeInTheDocument();
  });

  it("the handover offer decides from the wish detail, not the list row", async () => {
    const user = userEvent.setup();
    // The row is a snapshot from the last list fetch; the dialog's detail is fresh
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: null, assigned_to_name: null }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: 3 });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    // Offered on the detail's say-so, and worded generically — the row can't name an assignee it doesn't have
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/It's assigned to someone else/)).toBeInTheDocument();
    expect(markSpy).not.toHaveBeenCalled();
  });

  it("no handover offer when the detail says the wish is already the admin's", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue({ ...mockWishDetail, assigned_to_id: headerUser.id });
    const markSpy = vi.spyOn(api, "adminMarkPurchased").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await submitMarkPurchased(user);

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(1, expect.objectContaining({ purchased_where: "E2E Store" }));
    });
    expect(screen.queryByText("Assign this wish to yourself?")).toBeNull();
  });

  it("batch mark-purchased with someone else's wish offers the handover, and accepting sends the flag", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 1, assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const aliceRow = screen.getByText("Alice").closest("tr")!;
    await user.click(within(aliceRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Mark purchased (1)" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark purchased" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/1 of the 1 selected wish is assigned to someone else/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Yes, assign to me" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1], assign_to_self: true }));
    });
    expect(await screen.findByText("1 wish marked as purchased, 1 assigned to you")).toBeInTheDocument();
  });

  it("batch mark-purchased declines the handover without the flag", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: 3, assigned_to_name: "Jane Admin" }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 1, assigned_count: 0 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const aliceRow = screen.getByText("Alice").closest("tr")!;
    await user.click(within(aliceRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Mark purchased (1)" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark purchased" }));

    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Leave it with its assignee" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1] }));
    });
    expect(batchSpy.mock.calls[0]![0]).not.toHaveProperty("assign_to_self");
  });

  it("batch mark-purchased of unassigned wishes goes straight through and claims them", async () => {
    const user = userEvent.setup();
    // Unassigned is claimed outright — nobody to ask, so no offer
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: null, assigned_to_name: null }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 1, assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const aliceRow = screen.getByText("Alice").closest("tr")!;
    await user.click(within(aliceRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Mark purchased (1)" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark purchased" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1] }));
    });
    expect(batchSpy.mock.calls[0]![0]).not.toHaveProperty("assign_to_self");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText("1 wish marked as purchased, 1 assigned to you")).toBeInTheDocument();
  });

  it("batch mark-purchased of wishes already the admin's goes straight through", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue({
      wishes: [{ ...mockWish1, assigned_to_id: headerUser.id, assigned_to_name: headerUser.display_name }],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const batchSpy = vi.spyOn(api, "adminBatchMarkPurchased").mockResolvedValue({ marked_count: 1, assigned_count: 0 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const aliceRow = screen.getByText("Alice").closest("tr")!;
    await user.click(within(aliceRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Mark purchased (1)" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark purchased" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(expect.objectContaining({ wish_ids: [1] }));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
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
    await user.click(screen.getByRole("menuitem", { name: "Unassign" }));

    // Confirm gate — names the current assignee before clearing it
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Unassign this wish?")).toBeInTheDocument();
    expect(confirm).toHaveTextContent("assigned to Jane Admin");

    // Cancel backs out without unassigning
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(unassignSpy).not.toHaveBeenCalled();

    // Confirming on a second attempt clears the assignee
    await user.click(within(bobRow!).getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Unassign" }));
    const reopened = await screen.findByRole("alertdialog");
    await user.click(within(reopened).getByRole("button", { name: "Yes, unassign" }));

    // 0 is the backend's clear-FK sentinel — the batch endpoint unassigns
    await waitFor(() => {
      expect(unassignSpy).toHaveBeenCalledWith({ wish_ids: [2], assigned_to_id: 0 });
    });
  });

  it("batch assign confirms before overwriting existing assignees", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    // A second assignee so the re-assignment isn't a no-op on Jane's wish
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser, { id: 4, display_name: "Pete Purchaser" }]);
    const assignSpy = vi.spyOn(api, "adminBatchAssignWishes").mockResolvedValue({ assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Bob's wish is assigned to Jane — select it and re-assign to Pete
    const bobRow = screen.getAllByRole("row").find((row) => row.textContent?.includes("Bob"))!;
    await user.click(within(bobRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Batch assign (1)" }));

    const batchDialog = (await screen.findByText("1 wish")).closest<HTMLElement>(".fixed.inset-0.z-50")!;
    await user.selectOptions(within(batchDialog).getByRole("combobox"), "4");
    await user.click(within(batchDialog).getByRole("button", { name: "Assign" }));

    // Confirm gate — one of one selected wishes is already assigned
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Some of these wishes are already assigned")).toBeInTheDocument();
    expect(confirm).toHaveTextContent("1 of 1 selected wish is assigned to someone else and will be re-assigned.");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(assignSpy).not.toHaveBeenCalled();

    // Confirming sends the assignment
    await user.click(within(batchDialog).getByRole("button", { name: "Assign" }));
    const reopened = await screen.findByRole("alertdialog");
    await user.click(within(reopened).getByRole("button", { name: "Yes, assign" }));

    await waitFor(() => {
      expect(assignSpy).toHaveBeenCalledWith({ wish_ids: [2], assigned_to_id: 4 });
    });
  });

  it("batch assign to Unassigned confirms with the unassign wording", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const unassignSpy = vi.spyOn(api, "adminBatchAssignWishes").mockResolvedValue({ assigned_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    // Bob's wish is assigned to Jane — select it and unassign via the dialog
    const bobRow = screen.getAllByRole("row").find((row) => row.textContent?.includes("Bob"))!;
    await user.click(within(bobRow).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Batch assign (1)" }));

    const batchDialog = (await screen.findByText("1 wish")).closest<HTMLElement>(".fixed.inset-0.z-50")!;
    await user.selectOptions(within(batchDialog).getByRole("combobox"), "0");
    // The clear option flips the button to "Unassign"
    await user.click(within(batchDialog).getByRole("button", { name: "Unassign" }));

    // Confirm gate — clearing wording and the "Yes, unassign" label
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Some of these wishes are already assigned")).toBeInTheDocument();
    expect(confirm).toHaveTextContent("1 of 1 selected wish is assigned and will be unassigned.");
    await user.click(within(confirm).getByRole("button", { name: "Yes, unassign" }));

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

  it("keeps the selection when the column set changes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Select all wishes on this page"));

    // Showing another column changes what the list asks for, not which rows it
    // returns — the selection has to survive the trip.
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    const menu = screen.getByTestId("table-settings-menu");
    await user.click(within(menu).getByRole("checkbox", { name: "Received At" }));
    await user.click(within(menu).getByRole("button", { name: "Apply" }));

    expect(screen.getByLabelText("Select all wishes on this page")).toBeChecked();
    expect(screen.getByText("Batch assign (2)")).toBeInTheDocument();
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
    expect(screen.getByRole("menuitem", { name: "Mark printed" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Mark unprinted" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Mark printed" }));
    await waitFor(() => expect(markSpy).toHaveBeenCalledWith(1));

    await user.click(within(legoRow).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Mark unprinted" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Mark printed" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Mark unprinted" }));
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

  it("batch unmarks the checkbox selection printed and reports the cleared count", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    // The server clears only the wishes that were actually stamped — one of the two here
    const batchSpy = vi.spyOn(api, "adminBatchUnmarkPrinted").mockResolvedValue({ unprinted_count: 1 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(await screen.findByLabelText("Select all wishes on this page"));
    await user.click(await screen.findByRole("button", { name: "Mark unprinted (2)" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ wish_ids: [1, 2] });
    });
    // Success toast + selection cleared
    await waitFor(() => {
      expect(screen.getByText("1 wish marked unprinted")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark unprinted (0)" })).toBeDisabled();
    });
  });

  it("batch marks the checkbox selection received through the dialog", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    const batchSpy = vi.spyOn(api, "adminBatchMarkReceived").mockResolvedValue({ received_count: 2 });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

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
      const searchInput = screen.getByPlaceholderText("Search every column…");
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

    // Save — the assignee change on an assigned wish hits the confirm gate
    await user.click(screen.getByText("Update"));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Clear this wish's assignee?")).toBeInTheDocument();
    // The list row shows the wish unassigned while the detail reports Jane —
    // the stale name is never shown; the dialog falls back to generic wording
    expect(confirm).toHaveTextContent("assigned to someone else");
    await user.click(within(confirm).getByRole("button", { name: "Yes, save" }));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    // 0 is the backend sentinel for clearing FK to NULL
    expect(callArgs[1]).toHaveProperty("assigned_to_id", 0);
  });

  it("edit form shows Type as a disabled text field", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(mockWishDetail);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(mockWishDetail);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    await user.click(screen.getAllByText("Edit")[0]!);
    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    const typeField = screen.getByLabelText("Type") as HTMLInputElement;
    expect(typeField.tagName).toBe("INPUT");
    expect(typeField.value).toBe("practical");
    expect(typeField).toBeDisabled();
  });

  it("edit-form assignee change to another user confirms with the re-assign title", async () => {
    const user = userEvent.setup();

    // Wish detail assigned to Jane (3); the dropdown offers Pete (4)
    const wishAssigned: WishDetail = {
      ...mockWishDetail,
      assigned_to_id: 3,
    };

    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser, { id: 4, display_name: "Pete Purchaser" }]);
    vi.spyOn(api, "adminGetWish").mockResolvedValue(wishAssigned);
    vi.spyOn(api, "adminUpdateWish").mockResolvedValue(wishAssigned);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Open edit form and re-assign from Jane to Pete
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText("Edit Wish")).toBeInTheDocument();
    });

    const assignedSelect = screen.getByLabelText("Assigned To");
    await user.selectOptions(assignedSelect, "4");
    await user.click(screen.getByText("Update"));

    // Confirm gate — re-assign wording naming the new assignee
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Re-assign this wish?")).toBeInTheDocument();
    expect(confirm).toHaveTextContent("assign it to Pete Purchaser");
    await user.click(within(confirm).getByRole("button", { name: "Yes, save" }));

    await waitFor(() => {
      expect(api.adminUpdateWish).toHaveBeenCalled();
    });
    const callArgs = (api.adminUpdateWish as ReturnType<typeof vi.spyOn>).mock.calls[0];
    expect(callArgs[1]).toHaveProperty("assigned_to_id", 4);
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
    await user.click(screen.getByRole("button", { name: "Table settings" }));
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
    // The ID column filters by display-ID prefix
    expect(screen.getByLabelText("Filter by ID")).toBeInTheDocument();

    // From/to date pair for the visible date column
    expect(screen.getByLabelText("Purchased from")).toBeInTheDocument();
    expect(screen.getByLabelText("Purchased to")).toBeInTheDocument();

    // No input for the sort-only Type column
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

  it("sends display_id while the ID filter has a value and drops it once cleared", async () => {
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

      await user.type(screen.getByLabelText("Filter by ID"), "3-2");
      await waitFor(() => expect(lastListParams()?.display_id).toBe("3-2"));

      // The refetch swaps the table for a spinner, so re-locate the input
      await user.clear(await screen.findByLabelText("Filter by ID"));
      await waitFor(() => expect(lastListParams()?.display_id).toBeUndefined());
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

    // The ID header is sortable too (the display-ID hierarchy cycle has its
    // own test below)
    expect(screen.getByRole("button", { name: "Sort by ID" })).toBeInTheDocument();
  });

  it("cycles ID column sort display_id asc → desc → cleared on header click", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const idButton = () => screen.getByRole("button", { name: /Sort by ID/ });
    const lastListParams = () => {
      const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined;
    };

    // asc — the backend's special multi-key display-ID hierarchy order
    await user.click(idButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("display_id"));
    expect(idButton()).toHaveTextContent("↑");

    // desc
    await user.click(idButton());
    await waitFor(() => expect(lastListParams()?.sort).toBe("-display_id"));
    expect(idButton()).toHaveTextContent("↓");

    // cleared → back to the grouped default (idle double arrow)
    await user.click(idButton());
    await waitFor(() => expect(lastListParams()?.sort).toBeUndefined());
    expect(idButton()).toHaveTextContent("⇅");
  });

  it("restores a persisted display_id sort from the saved view", async () => {
    localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sortField: "-display_id" }));
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const calls = (api.adminListWishes as ReturnType<typeof vi.spyOn>).mock.calls;
    expect((calls[calls.length - 1]?.[0] as AdminWishesListParams | undefined)?.sort).toBe("-display_id");
    expect(screen.getByRole("button", { name: /Sort by ID/ })).toHaveTextContent("↓");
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
    await user.click(screen.getByRole("button", { name: "Table settings" }));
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

  it("hides gift-sponsored families' wishes by default; the Sponsored column is hidden by default too", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // The "Sponsorship" select defaults to "Needs a gift" and the list
    // requests only wishes with no gift commitment
    expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("needs_gift");
    expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_gift_sponsored: false }));

    // The Sponsored column itself is hidden by default (new column)…
    expect(screen.queryByRole("button", { name: "Sort by Sponsored" })).not.toBeInTheDocument();

    // …but available in the ColumnToggle popover; enabling it renders the
    // gift-linked emoji on the sponsored row (Bob's) and a dash on the other
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    await user.click(screen.getByLabelText("Sponsored"));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sort by Sponsored" })).toBeInTheDocument();
    });
    const sponsoredLink = screen.getByRole("img", { name: "Gift-sponsored" }).closest("a");
    expect(sponsoredLink).toHaveAttribute("href", "/donor/claims/42");
    expect(screen.getByText("🎁")).toBeInTheDocument();
  });

  it("the Sponsorship dropdown switches between the work queue, unsponsored, sponsored, both, and a single sponsor", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminListClaimSponsors").mockResolvedValue({
      sponsors: [
        { user_id: 7, display_name: "Alice Donor", email: "alice@example.com" },
        { user_id: 8, display_name: "Bob Donor", email: "bob@example.com" },
      ],
    });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Sponsor options are labeled with display name + email. Note: each
    // filter change swaps the query key, so the page briefly shows the
    // loading spinner (remounting the toolbar) — re-query the select for
    // every interaction instead of holding a stale reference.
    const sponsoredBySelect = () => screen.getByLabelText("Sponsorship filter");
    await waitFor(() => {
      expect(
        within(sponsoredBySelect() as HTMLElement).getByRole("option", { name: "Alice Donor (alice@example.com)" })
      ).toBeInTheDocument();
    });
    expect(within(sponsoredBySelect() as HTMLElement).getByRole("option", { name: "Needs a gift" })).toBeInTheDocument();
    expect(within(sponsoredBySelect() as HTMLElement).getByRole("option", { name: "Unsponsored" })).toBeInTheDocument();
    expect(within(sponsoredBySelect() as HTMLElement).getByRole("option", { name: "Sponsored" })).toBeInTheDocument();
    expect(within(sponsoredBySelect() as HTMLElement).getByRole("option", { name: "Sponsored or not" })).toBeInTheDocument();

    // "Sponsored" asks for any active claim, from any donor
    await user.selectOptions(sponsoredBySelect(), "sponsored");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: true, family_sponsored_by: undefined })
      );
    });

    // "Sponsored or not" lifts the sponsorship filter entirely
    await user.selectOptions(sponsoredBySelect(), "any");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: undefined, family_sponsored_by: undefined })
      );
    });

    // A sponsor narrows to that donor's claims (no family_sponsored alongside)
    await user.selectOptions(sponsoredBySelect(), "7");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: undefined, family_sponsored_by: 7 })
      );
    });

    // "Needs a gift" is the default work queue: no gift commitment, so
    // cash-sponsored families stay visible alongside unsponsored ones
    await user.selectOptions(sponsoredBySelect(), "needs_gift");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_gift_sponsored: false, family_sponsored: undefined, family_sponsored_by: undefined })
      );
    });

    // "Unsponsored" narrows further to families with no claim at all
    await user.selectOptions(sponsoredBySelect(), "none");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: false, family_sponsored_by: undefined })
      );
    });
  });

  it("the Sponsorship type dropdown sends the type filter", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // The work-queue default disables the type filter — the backend rejects the pair
    const typeSelect = () => screen.getByLabelText("Sponsorship type filter");
    const sponsoredBySelect = () => screen.getByLabelText("Sponsorship filter");
    expect(typeSelect()).toBeDisabled();
    // …and explains itself while greyed out
    expect(typeSelect()).toHaveAttribute("title", 'Pick a "Sponsorship" filter first');
    expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsorship_type: undefined }));

    // A sponsorship selection makes it applicable again — re-query per interaction, the toolbar
    // remounts while the new query loads
    await user.selectOptions(sponsoredBySelect(), "any");
    await waitFor(() => {
      expect(typeSelect()).toBeEnabled();
    });

    await user.selectOptions(typeSelect(), "gifts");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: undefined, family_sponsorship_type: "gifts" })
      );
    });

    await user.selectOptions(typeSelect(), "");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsorship_type: undefined }));
    });
  });

  it("a commitment type replaces the sponsored flag instead of pairing with it", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // "Sponsored" alone asks for any active claim
    const sponsoredBySelect = () => screen.getByLabelText("Sponsorship filter");
    const typeSelect = () => screen.getByLabelText("Sponsorship type filter");
    await user.selectOptions(sponsoredBySelect(), "sponsored");
    await waitFor(() => {
      expect(typeSelect()).toBeEnabled();
    });
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored: true }));
    });

    // Adding a type: a claim of that type already implies sponsored, and the
    // backend rejects family_sponsored alongside family_sponsorship_type (422)
    // — so the flag drops out and only the type goes out.
    await user.selectOptions(typeSelect(), "gifts");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: undefined, family_sponsored_by: undefined, family_sponsorship_type: "gifts" })
      );
    });

    // Clearing the type brings the flag back
    await user.selectOptions(typeSelect(), "");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored: true, family_sponsorship_type: undefined })
      );
    });
  });

  // Sponsorship tokens that reject a commitment type, and the flag each sends instead
  const TYPE_FILTER_DISABLED_TOKENS: Array<[string, { family_sponsored?: boolean; family_gift_sponsored?: boolean }]> = [
    ["none", { family_sponsored: false }],
    ["needs_gift", { family_gift_sponsored: false }],
  ];

  it.each(TYPE_FILTER_DISABLED_TOKENS)("switching Sponsorship to %s clears and disables the type filter", async (token, expected) => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
    vi.spyOn(api, "adminListClaimSponsors").mockResolvedValue({
      sponsors: [{ user_id: 7, display_name: "Alice Donor", email: "alice@example.com" }],
    });

    wrap(<AdminWishes />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const typeSelect = () => screen.getByLabelText("Sponsorship type filter");
    const sponsoredBySelect = () => screen.getByLabelText("Sponsorship filter");
    await user.selectOptions(sponsoredBySelect(), "7");
    await waitFor(() => {
      expect(typeSelect()).toBeEnabled();
    });
    await user.selectOptions(typeSelect(), "cash");
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored_by: 7, family_sponsorship_type: "cash" })
      );
    });

    // Both tokens reject the pair: the type visibly resets to "Any" and the
    // select greys out, so the 422 combination never goes out
    await user.selectOptions(sponsoredBySelect(), token);
    await waitFor(() => {
      expect(typeSelect()).toHaveValue("");
      expect(typeSelect()).toBeDisabled();
    });
    await waitFor(() => {
      expect(api.adminListWishes).toHaveBeenLastCalledWith(
        expect.objectContaining({ family_sponsored_by: undefined, family_sponsorship_type: undefined, ...expected })
      );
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

    it("keeps a saved sponsorship / sponsorship-type view", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem(
        "kim:listView:adminWishes:filters",
        JSON.stringify({ sponsoredBy: "any", sponsorshipType: "cash", showSponsored: true })
      );

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The saved selections survive (and the stale showSponsored key is dropped)
      expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("any");
      expect(screen.getByLabelText("Sponsorship type filter")).toHaveValue("cash");
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(
          expect.objectContaining({ family_sponsored: undefined, family_sponsorship_type: "cash" })
        );
      });
    });

    it("keeps a saved sponsorship token (a non-donor selection is never dropped with the sponsor list)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "sponsored" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // "Sponsored" is not a donor id, so the (empty) sponsor list can't
      // invalidate it the way a stale donor id gets dropped
      expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("sponsored");
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(
          expect.objectContaining({ family_sponsored: true, family_sponsored_by: undefined })
        );
      });
    });

    it("drops a stale saved sponsorship value back to the default", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "not-a-sponsor", sponsorshipType: "bogus" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("needs_gift");
      expect(screen.getByLabelText("Sponsorship type filter")).toHaveValue("");
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_gift_sponsored: false }));
      });
    });

    it("keeps a saved sponsorship donor id while that donor is still a sponsor", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      vi.spyOn(api, "adminListClaimSponsors").mockResolvedValue({
        sponsors: [{ user_id: 7, display_name: "Alice Donor", email: "alice@example.com" }],
      });
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "7" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The saved id is in the loaded sponsor list — it survives
      expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("7");
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored_by: 7 }));
      });
    });

    it("drops a saved sponsorship donor id once the sponsor list shows the donor is no longer a sponsor", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      // Default sponsor list is empty — the saved id has no matching option
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "7", sponsorshipType: "cash" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The select falls back to the default instead of sitting blank with an
      // invisible active filter — and the fallback to "Needs a gift" also
      // clears the (now-inapplicable) sponsorship type
      await waitFor(() => {
        expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("needs_gift");
      });
      expect(screen.getByLabelText("Sponsorship type filter")).toHaveValue("");
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(
          expect.objectContaining({ family_gift_sponsored: false, family_sponsored_by: undefined, family_sponsorship_type: undefined })
        );
      });
    });

    it("drops a saved sponsorship type saved alongside Unsponsored (contradictory combination)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "none", sponsorshipType: "cash" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The type never reaches the list call — the backend would reject the
      // family_sponsored=false + type combination with a 422
      expect(screen.getByLabelText("Sponsorship type filter")).toHaveValue("");
      expect(screen.getByLabelText("Sponsorship type filter")).toBeDisabled();
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(
          expect.objectContaining({ family_sponsored: false, family_sponsorship_type: undefined })
        );
      });
    });

    it("keeps a saved sponsorship donor id when the sponsors fetch fails (an error is not evidence the sponsor is gone)", async () => {
      vi.spyOn(api, "adminListWishes").mockResolvedValue(mockWishListResponse);
      vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockUser]);
      vi.spyOn(api, "adminListClaimSponsors").mockRejectedValue(new Error("boom"));
      localStorage.setItem("kim:listView:adminWishes:filters", JSON.stringify({ sponsoredBy: "7" }));

      wrap(<AdminWishes />);

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      // The saved filter survives the failed sponsors load, and the select
      // renders the id as an explicit option instead of sitting blank
      await waitFor(() => {
        expect(api.adminListWishes).toHaveBeenLastCalledWith(expect.objectContaining({ family_sponsored_by: 7 }));
      });
      await waitFor(() => {
        expect(screen.getByLabelText("Sponsorship filter")).toHaveValue("7");
      });
      expect(
        within(screen.getByLabelText("Sponsorship filter") as HTMLElement).getByRole("option", { name: "Sponsors unavailable" })
      ).toBeInTheDocument();
    });
  });
});
