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
import type { FamilyDetail, FamilyListResponse, ReferrerDropdownItem, UserDropdownItem } from "../types";
import AdminFamilies from "./AdminFamilies";

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const mockReferrer: ReferrerDropdownItem = { id: 1, name: "Hope Referrer" };
const mockDeliveryUser: UserDropdownItem = { id: 7, display_name: "Delivery Dan" };

function makeFamily(overrides: Partial<FamilyDetail>): FamilyDetail {
  return {
    id: 0,
    referrer_id: 1,
    referrer_name: "Hope Referrer",
    delivery_user_id: null,
    delivery_user_name: null,
    display_id: null,
    family_name: "The Default",
    bio: null,
    address: "123 Main St",
    phone_number: "",
    family_wish: "",
    contact_name: "",
    deleted_at: null,
    person_count: 0,
    verification_status: "verified",
    wish_approval_status: "entering_wishes",
    wish_review_requested_at: null,
    wish_rejection_reason: null,
    referrer_notes: null,
    contact_email: null,
    claim_status: null,
    claim_commitment_type: null,
    claim_donor_name: null,
    claim_id: null,
    ...overrides,
  };
}

// Family-locked: "Unapprove" hidden, "Fully approve" shown, edit without confirmation
const mockFamily1 = makeFamily({
  id: 1,
  display_id: "F-101",
  family_name: "The Johnsons",
  contact_name: "Jane Johnson",
  contact_email: "jane@example.com",
  family_wish: "A new bed",
  phone_number: "5551234567",
  address: "1 Johnson Way",
});

// Admin-locked: "Fully approve" hidden, "Unapprove" shown, edit requires confirmation
const mockFamily2 = makeFamily({
  id: 2,
  display_id: "F-102",
  family_name: "The Smiths",
  contact_name: "Sam Smith",
  family_wish: "A tent",
  phone_number: "5557654321",
  address: "2 Smith Lane",
  wish_approval_status: "fully_approved",
});

const mockFamilyDeleted = makeFamily({
  id: 3,
  display_id: "F-103",
  family_name: "The Gones",
  contact_name: "Ghost G",
  family_wish: "Nothing",
  deleted_at: "2025-02-02T00:00:00Z",
});

const mockListResponse: FamilyListResponse = {
  families: [mockFamily1, mockFamily2],
  total: 2,
  page: 1,
  page_size: 20,
  total_pages: 1,
};

const mockDeletedResponse: FamilyListResponse = {
  families: [mockFamilyDeleted],
  total: 1,
  page: 1,
  page_size: 20,
  total_pages: 1,
};

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (ui: React.ReactElement) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/families"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>{ui}</AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/** Renders Manage Families plus probe routes for the slip pages, so batch
    print navigation is asserted on the resulting URL. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

const wrapWithSlipRoutes = () => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/families"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <Routes>
              <Route path="/admin/families" element={<AdminFamilies />} />
              <Route path="/admin/packing-slips" element={<LocationProbe />} />
              <Route path="/admin/delivery-slips" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function mockListApis() {
  vi.spyOn(api, "adminListFamilies").mockResolvedValue(mockListResponse);
  vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
  vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
  vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser]);
}

/** Opens the kebab dropdown for the given row (0-based) and returns the menu. */
async function openRowMenu(user: ReturnType<typeof userEvent.setup>, row: number) {
  const triggers = screen.getAllByRole("button", { name: "More actions" });
  await user.click(triggers[row]!);
  return screen.getByRole("menu");
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("AdminFamilies", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("renders loading state initially", () => {
    vi.spyOn(api, "adminListFamilies").mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([]);

    wrap(<AdminFamilies />);
    expect(document.querySelector("svg.animate-spin")).toBeInTheDocument();
  });

  it("renders family list with mocked data", async () => {
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    expect(screen.getByText("The Smiths")).toBeInTheDocument();
    expect(screen.getByText("Jane Johnson")).toBeInTheDocument();
    expect(screen.getByText("A new bed")).toBeInTheDocument();
    // Referrer name renders as a link on each row
    expect(screen.getAllByText("Hope Referrer")).toHaveLength(2);
    // Manage + Edit actions on active families
    expect(screen.getAllByText("Manage")).toHaveLength(2);
    expect(screen.getAllByText("Edit")).toHaveLength(2);
  });

  it("shows the Referrer Notes header by default and renders the family's note", async () => {
    mockListApis();
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Noteds", referrer_notes: "Extra attention needed" })],
    });

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByRole("columnheader", { name: "Referrer Notes" })).toBeInTheDocument();
    });
    expect(await screen.findByText("Extra attention needed")).toBeInTheDocument();
  });

  it("shows empty state when no families", async () => {
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({ families: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([]);

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("No families yet.")).toBeInTheDocument();
    });
  });

  it("row Send email opens the composer prefilled with the family contact email", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const menu = await openRowMenu(user, 0);
    await user.click(within(menu).getByRole("menuitem", { name: "Send email" }));

    expect(await screen.findByText("Send email")).toBeInTheDocument();
    expect(screen.getByText("Family F-101 — The Johnsons")).toBeInTheDocument();
    expect(screen.getByLabelText("Recipient")).toHaveValue("jane@example.com");
    // The family's wish is shown in the context block (scoped to the dialog —
    // the Family Wish column shows the same text in the table row)
    expect(within(screen.getByRole("dialog")).getByText("A new bed")).toBeInTheDocument();
  });

  it("switches to Deleted tab and fetches deleted families", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Deleted" }));

    await waitFor(() => {
      expect(api.adminListDeletedFamilies).toHaveBeenCalled();
    });

    expect(screen.getByText("The Gones")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    // Create button is hidden in the deleted view
    expect(screen.queryByRole("button", { name: "+ Add family" })).not.toBeInTheDocument();
  });

  it("restore flow confirms, calls API, and shows toast", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminRestoreFamily").mockResolvedValue(makeFamily({ id: 3, family_name: "The Gones", deleted_at: null }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Deleted" }));

    await waitFor(() => {
      expect(screen.getByText("The Gones")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(screen.getByText(/Restore family/)).toBeInTheDocument();
    });
    expect(api.adminRestoreFamily).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, restore" }));

    await waitFor(() => {
      expect(api.adminRestoreFamily).toHaveBeenCalledWith(3, expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByText("Family restored")).toBeInTheDocument();
    });
  });

  it("delete flow opens confirm dialog and calls API", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminDeleteFamily").mockResolvedValue(undefined);

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const menu = await openRowMenu(user, 0);
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.getByText(/Delete family/)).toBeInTheDocument();
    });
    expect(api.adminDeleteFamily).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, delete" }));

    await waitFor(() => {
      expect(api.adminDeleteFamily).toHaveBeenCalledWith(1, expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByText("Family deleted")).toBeInTheDocument();
    });
  });

  it("editing an admin-locked family requires confirmation before update", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminGetFamily").mockImplementation((id: number) => Promise.resolve(id === 1 ? mockFamily1 : mockFamily2));
    vi.spyOn(api, "adminUpdateFamily").mockResolvedValue(makeFamily({ ...mockFamily2, family_name: "The Smiths Updated" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Smiths")).toBeInTheDocument();
    });

    // Row 1 = The Smiths (admin-locked)
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[1]!);

    await waitFor(() => {
      expect(screen.getByText(/Edit Family #F-102/)).toBeInTheDocument();
    });

    const nameInput = screen.getByLabelText("Family Name");
    await user.clear(nameInput);
    await user.type(nameInput, "The Smiths Updated");
    await user.click(screen.getByRole("button", { name: "Update" }));

    // Confirmation dialog appears before the update fires
    await waitFor(() => {
      expect(screen.getByText(/Edit admin-approved family\?/)).toBeInTheDocument();
    });
    expect(api.adminUpdateFamily).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, update" }));

    await waitFor(() => {
      expect(api.adminUpdateFamily).toHaveBeenCalledWith(2, { family_name: "The Smiths Updated" });
    });
    await waitFor(() => {
      expect(screen.getByText("Family updated")).toBeInTheDocument();
    });
  });

  it("canceling the lock-edit confirmation does not call update", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminGetFamily").mockImplementation((id: number) => Promise.resolve(id === 1 ? mockFamily1 : mockFamily2));
    vi.spyOn(api, "adminUpdateFamily").mockResolvedValue(mockFamily2);

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Smiths")).toBeInTheDocument();
    });

    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[1]!);

    await waitFor(() => {
      expect(screen.getByText(/Edit Family #F-102/)).toBeInTheDocument();
    });

    const nameInput = screen.getByLabelText("Family Name");
    await user.clear(nameInput);
    await user.type(nameInput, "The Smiths Updated");
    await user.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => {
      expect(screen.getByText(/Edit admin-approved family\?/)).toBeInTheDocument();
    });

    // The confirm overlay is rendered on top of the still-open edit form, which
    // has its own Cancel button — scope to the overlay.
    const confirmOverlay = screen.getByText(/Edit admin-approved family\?/).closest<HTMLDivElement>("div.fixed");
    expect(confirmOverlay).not.toBeNull();
    await user.click(within(confirmOverlay!).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByText(/Edit admin-approved family\?/)).not.toBeInTheDocument();
    });
    expect(api.adminUpdateFamily).not.toHaveBeenCalled();
  });

  it("editing an unlocked family updates without confirmation", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminGetFamily").mockImplementation((id: number) => Promise.resolve(id === 1 ? mockFamily1 : mockFamily2));
    vi.spyOn(api, "adminUpdateFamily").mockResolvedValue(makeFamily({ ...mockFamily1, family_name: "The Johnsons 2" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Row 0 = The Johnsons (family-locked)
    const editButtons = screen.getAllByText("Edit");
    await user.click(editButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Edit Family #F-101/)).toBeInTheDocument();
    });

    const nameInput = screen.getByLabelText("Family Name");
    await user.clear(nameInput);
    await user.type(nameInput, "The Johnsons 2");
    await user.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => {
      expect(api.adminUpdateFamily).toHaveBeenCalledWith(1, { family_name: "The Johnsons 2" });
    });
    expect(screen.queryByText(/Edit admin-approved family\?/)).not.toBeInTheDocument();
  });

  it("dropdown items respect the wish approval status", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Row 0 — entering wishes: "Unapprove" hidden, "Fully approve" shown
    let menu = await openRowMenu(user, 0);
    expect(within(menu).queryByRole("menuitem", { name: "Unapprove" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Fully approve" })).toBeInTheDocument();

    const triggers = screen.getAllByRole("button", { name: "More actions" });
    await user.click(triggers[0]!); // close
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Row 1 — fully approved: "Unapprove" shown, "Fully approve" hidden
    menu = await openRowMenu(user, 1);
    expect(within(menu).getByRole("menuitem", { name: "Unapprove" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Fully approve" })).not.toBeInTheDocument();
  });

  it("fully approve flow confirms and calls API", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminApproveWishes").mockResolvedValue(mockFamily1);

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const menu = await openRowMenu(user, 0);
    await user.click(within(menu).getByRole("menuitem", { name: "Fully approve" }));

    await waitFor(() => {
      expect(screen.getByText(/Fully approve family/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Yes, fully approve" }));

    await waitFor(() => {
      expect(api.adminApproveWishes).toHaveBeenCalledWith(1);
    });
    await waitFor(() => {
      expect(screen.getByText("Family fully approved and visible to donors")).toBeInTheDocument();
    });
  });

  it("unapprove flow confirms and calls API", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminResetWishState").mockResolvedValue(mockFamily2);

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Smiths")).toBeInTheDocument();
    });

    const menu = await openRowMenu(user, 1);
    await user.click(within(menu).getByRole("menuitem", { name: "Unapprove" }));

    await waitFor(() => {
      expect(screen.getByText(/Unapprove family/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Yes, unapprove" }));

    await waitFor(() => {
      expect(api.adminResetWishState).toHaveBeenCalledWith(2);
    });
    await waitFor(() => {
      expect(screen.getByText("Family unapproved — they can now edit their wishes")).toBeInTheDocument();
    });
  });

  it("cash only filter sends the cash_only param and persists the choice", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const select = screen.getByLabelText("Cash only status filter") as HTMLSelectElement;
    await user.selectOptions(select, "true");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ cash_only: true }));
    });
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(expect.objectContaining({ cashOnly: "true" }));

    // The param change remounts the filter bar — re-query before the next interaction
    await user.selectOptions(await screen.findByLabelText("Cash only status filter"), "false");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ cash_only: false }));
    });
  });

  it("delivery method filter sends the delivery_method param and persists the choice", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const select = screen.getByLabelText("Delivery method filter") as HTMLSelectElement;
    await user.selectOptions(select, "pickup");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_method: "pickup" }));
    });
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(
      expect.objectContaining({ deliveryMethod: "pickup" })
    );

    // The param change remounts the filter bar — re-query before the next interaction
    await user.selectOptions(await screen.findByLabelText("Delivery method filter"), "unset");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_method: "unset" }));
    });

    await user.selectOptions(await screen.findByLabelText("Delivery method filter"), "");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_method).toBeUndefined();
    });
  });

  it("delivery time filter sends the delivery_time param and persists the choice", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const select = screen.getByLabelText("Delivery time filter") as HTMLSelectElement;
    await user.selectOptions(select, "morning");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_time: "morning" }));
    });
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(
      expect.objectContaining({ deliveryTime: "morning" })
    );

    await user.selectOptions(await screen.findByLabelText("Delivery time filter"), "unset");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_time: "unset" }));
    });

    await user.selectOptions(await screen.findByLabelText("Delivery time filter"), "");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_time).toBeUndefined();
    });
  });

  it("delivery date header cycles sort and its date boxes send the from/to params", async () => {
    const user = userEvent.setup();
    mockListApis();

    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "delivery_date"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Delivery Date/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "delivery_date" }));
    });
    expect(sortButton()).toHaveTextContent("↑");

    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-delivery_date" }));
    });

    await user.type(screen.getByLabelText("Delivery Date from"), "2026-12-15");
    await user.type(screen.getByLabelText("Delivery Date to"), "2026-12-16");
    // The date boxes debounce (1000ms) after the last keystroke, so allow
    // more than the default waitFor window for the refetch.
    await waitFor(
      () => {
        expect(api.adminListFamilies).toHaveBeenLastCalledWith(
          expect.objectContaining({ delivery_date_from: "2026-12-15", delivery_date_to: "2026-12-16" })
        );
      },
      { timeout: 3000 }
    );
  });

  it("handed off filter sends the handed_off param and persists the choice", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const select = screen.getByLabelText("Handed off filter") as HTMLSelectElement;
    await user.selectOptions(select, "true");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ handed_off: true }));
    });
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(expect.objectContaining({ handedOff: "true" }));

    // The param change remounts the filter bar — re-query before the next interaction
    await user.selectOptions(await screen.findByLabelText("Handed off filter"), "false");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ handed_off: false }));
    });

    await user.selectOptions(await screen.findByLabelText("Handed off filter"), "");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.handed_off).toBeUndefined();
    });
  });

  it("handed-off header is labelled and cycles sort asc → desc", async () => {
    const user = userEvent.setup();
    mockListApis();

    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "handed_off_at"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Handed Off/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "handed_off_at" }));
    });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-handed_off_at" }));
    });

    await user.type(screen.getByLabelText("Handed Off from"), "2026-12-15");
    await user.type(screen.getByLabelText("Handed Off to"), "2026-12-16");
    // The date boxes debounce (1000ms) after the last keystroke, so allow
    // more than the default waitFor window for the refetch.
    await waitFor(
      () => {
        expect(api.adminListFamilies).toHaveBeenLastCalledWith(
          expect.objectContaining({ handed_off_at_from: "2026-12-15", handed_off_at_to: "2026-12-16" })
        );
      },
      { timeout: 3000 }
    );
  });

  it("delivery time header cycles sort asc → desc → cleared", async () => {
    const user = userEvent.setup();
    mockListApis();

    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "delivery_time"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Delivery Time/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "delivery_time" }));
    });

    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-delivery_time" }));
    });

    await user.click(sortButton());
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
  });

  it("delivery person filter sends the delivery_person param and persists the choice", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const select = (await screen.findByLabelText("Delivery person filter")) as HTMLSelectElement;
    await user.selectOptions(select, "7");

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_person: "7" }));
    });
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(
      expect.objectContaining({ deliveryPerson: "7" })
    );

    // The param change remounts the filter bar — re-query before the next interaction
    await user.selectOptions(await screen.findByLabelText("Delivery person filter"), "assigned");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_person: "assigned" }));
    });

    await user.selectOptions(await screen.findByLabelText("Delivery person filter"), "unassigned");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_person: "unassigned" }));
    });

    await user.selectOptions(await screen.findByLabelText("Delivery person filter"), "");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_person).toBeUndefined();
    });
  });

  it("delivery person header cycles sort asc → desc → cleared", async () => {
    const user = userEvent.setup();
    mockListApis();

    // Delivery Person column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "delivery"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Delivery Person/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "delivery_user_name" }));
    });
    expect(sortButton()).toHaveTextContent("↑");

    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-delivery_user_name" }));
    });
    expect(sortButton()).toHaveTextContent("↓");

    await user.click(sortButton());
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
    expect(sortButton()).toHaveTextContent("⇅");
  });

  it("delivery method header cycles sort asc → desc → cleared", async () => {
    const user = userEvent.setup();
    mockListApis();

    // Delivery Method column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "delivery_method"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Delivery Method/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "delivery_method" }));
    });
    expect(sortButton()).toHaveTextContent("↑");

    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-delivery_method" }));
    });
    expect(sortButton()).toHaveTextContent("↓");

    await user.click(sortButton());
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
    expect(sortButton()).toHaveTextContent("⇅");
  });

  it("person count header cycles sort asc/desc", async () => {
    const user = userEvent.setup();
    mockListApis();

    // Person Count column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "person_count"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const sortButton = screen.getByRole("button", { name: /Person Count/ });
    await user.click(sortButton);

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "person_count" }));
    });

    await user.click(screen.getByRole("button", { name: /Person Count/ }));

    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-person_count" }));
    });
  });

  it("address column renders addresses and cycles sort asc → desc → cleared", async () => {
    const user = userEvent.setup();
    mockListApis();

    // Address column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "address"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByText("1 Johnson Way")).toBeInTheDocument();
    expect(screen.getByText("2 Smith Lane")).toBeInTheDocument();

    const sortButton = () => screen.getByRole("button", { name: /Address/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "address" }));
    });
    expect(sortButton()).toHaveTextContent("↑");

    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-address" }));
    });
    expect(sortButton()).toHaveTextContent("↓");

    await user.click(sortButton());
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
    expect(sortButton()).toHaveTextContent("⇅");
  });

  it("address header filter sends search_address and drops it once cleared", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const lastParams = () => {
      const calls = (api.adminListFamilies as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0];
    };
    try {
      mockListApis();
      localStorage.setItem(
        "kim:columns:adminFamilies",
        JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "address"])
      );
      wrap(<AdminFamilies />);
      await waitFor(() => {
        expect(screen.getByText("The Johnsons")).toBeInTheDocument();
      });
      await user.type(screen.getByLabelText("Filter by Address"), "Johnson Way");
      await waitFor(() => expect(lastParams()?.search_address).toBe("Johnson Way"));
      await user.clear(await screen.findByLabelText("Filter by Address"));
      await waitFor(() => expect(lastParams()?.search_address).toBeUndefined());
    } finally {
      vi.useRealTimers();
    }
  });

  it("hydrates the address filter and sort from storage", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ searchAddress: "Oak", sortField: "-address" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    // search_address is debounced (1000 ms), so allow extra time
    await waitFor(
      () => {
        expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ search_address: "Oak", sort: "-address" }));
      },
      { timeout: 3000 }
    );
  });

  it("newest first toggle sends sort=-created_at and clears it when toggled off", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const toggle = screen.getByRole("button", { name: "Newest first" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    // The sort change swaps the query key, so the page's spinner gate unmounts
    // and remounts the filter bar — re-query the button after each toggle.
    await user.click(toggle);
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });
    expect(await screen.findByRole("button", { name: "Newest first" })).toHaveAttribute("aria-pressed", "true");

    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
  });

  it("newest first and the person count column sort are mutually exclusive", async () => {
    const user = userEvent.setup();
    mockListApis();

    // Person Count column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "person_count"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Newest first is on — the column sort takes over. Each toggle swaps the
    // query key and remounts the filter bar, so re-query (findByRole) before
    // every dependent click.
    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });

    await user.click(await screen.findByRole("button", { name: /Person Count/ }));
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "person_count" }));
    });

    // Column sort is on — newest first takes over
    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });
  });

  it("toggling newest first resets to page 1", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({ ...mockListResponse, total: 40 });

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Page 2" }));
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    });

    // The page-2 key change remounts the section — re-query the toggle.
    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, sort: "-created_at" }));
    });
  });

  it("create family flow calls API with form values", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminCreateFamily").mockImplementation((data: Parameters<typeof api.adminCreateFamily>[0]) =>
      Promise.resolve(makeFamily({ ...mockFamily1, ...data }))
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "+ Add family" }));

    await waitFor(() => {
      expect(screen.getByText("Add Family")).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText("Family Name"), "The Browns");
    await user.type(screen.getByLabelText("Contact Name"), "Bob Brown");
    await user.type(screen.getByLabelText("Family Wish"), "Toys");
    await user.type(screen.getByLabelText("Address"), "none");
    await user.type(screen.getByPlaceholderText("555-123-4567"), "5559998888");

    // Referrer select is required on create
    const referrerSelect = screen.getByLabelText("Referrer") as HTMLSelectElement;
    await user.selectOptions(referrerSelect, "1");

    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(api.adminCreateFamily).toHaveBeenCalledWith(
        expect.objectContaining({
          family_name: "The Browns",
          contact_name: "Bob Brown",
          family_wish: "Toys",
          address: "none",
          phone_number: "5559998888",
          referrer_id: 1,
        }),
        expect.anything()
      );
    });
  });
});

/* ------------------------------------------------------------------ */
/* Bulk delivery assignment                                            */
/* ------------------------------------------------------------------ */

describe("AdminFamilies — bulk delivery assignment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  /** Renders the page with the list loaded. */
  async function renderWithFamilies() {
    mockListApis();
    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
  }

  /** A row's checkbox — the select-all lives under its own label. */
  const rowCheckbox = (name: string) => screen.getByRole("checkbox", { name: `Select ${name}` });
  const selectAll = () => screen.getByRole("checkbox", { name: "Select all families on this page" });

  /** One family already on a driver — the overwrite gates. */
  async function renderWithAssignedFamily() {
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Johnsons", delivery_user_id: 7, delivery_user_name: "Delivery Dan" })],
    });
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser, { id: 9, display_name: "Driver Dee" }]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
  }

  it("assigns the checked families in one request", async () => {
    const user = userEvent.setup();
    const batchSpy = vi.spyOn(api, "adminBatchAssignFamilyDelivery").mockResolvedValue({ assigned_count: 2 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(rowCheckbox("The Smiths"));
    expect(screen.getByRole("button", { name: "Assign delivery person (2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Assign delivery person (2)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Person"), "7");
    await user.click(screen.getByRole("button", { name: "Assign" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ family_ids: [1, 2], delivery_user_id: 7 });
    });
    await waitFor(() => {
      expect(screen.getByText("2 families assigned")).toBeInTheDocument();
    });
    // The selection is spent — the bulk bar reads empty again
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
  });

  it("select-all checks every family on the page, and again unchecks them", async () => {
    const user = userEvent.setup();
    await renderWithFamilies();

    await user.click(selectAll());
    expect(rowCheckbox("The Johnsons")).toBeChecked();
    expect(rowCheckbox("The Smiths")).toBeChecked();
    expect(screen.getByRole("button", { name: "Assign delivery person (2)" })).toBeEnabled();

    await user.click(selectAll());
    expect(rowCheckbox("The Johnsons")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Assign delivery person (0)" })).toBeDisabled();
  });

  it("clearing the selection unassigns", async () => {
    const user = userEvent.setup();
    const batchSpy = vi.spyOn(api, "adminBatchAssignFamilyDelivery").mockResolvedValue({ assigned_count: 1 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Assign delivery person (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Person"), "0");
    await user.click(screen.getByRole("button", { name: "Unassign" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_user_id: 0 });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery person cleared for 1 family")).toBeInTheDocument();
    });
  });

  it("hides the checkboxes on the deleted tab", async () => {
    const user = userEvent.setup();
    await renderWithFamilies();

    await user.click(screen.getByRole("tab", { name: "Deleted" }));

    await waitFor(() => {
      expect(screen.getByText("The Gones")).toBeInTheDocument();
    });
    expect(screen.queryByRole("checkbox", { name: "Select all families on this page" })).not.toBeInTheDocument();
    expect(screen.queryByText("Bulk actions")).not.toBeInTheDocument();
  });

  it("still offers unassign when no delivery accounts exist", async () => {
    const user = userEvent.setup();
    // No delivery users in the dropdown → nothing to assign, but clearing a
    // stale assignment must stay reachable (the backend takes 0 with no target).
    vi.spyOn(api, "adminListFamilies").mockResolvedValue(mockListResponse);
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Assign delivery person (1)" }));

    const select = screen.getByLabelText("Delivery Person") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Select…", "No delivery person assigned"]);
  });

  it("holds the picker until the delivery accounts arrive", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilies").mockResolvedValue(mockListResponse);
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    // Never resolves, so the dialog stays in its loading state.
    vi.spyOn(api, "adminGetUsersDropdown").mockReturnValue(new Promise(() => {}));
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Assign delivery person (1)" }));

    // Half the options would read as "this driver has nothing to assign to".
    expect(screen.queryByLabelText("Delivery Person")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  it("keeps the selection when the column set changes", async () => {
    const user = userEvent.setup();
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));

    // Showing the Delivery Person column changes what the list asks for, not which
    // rows it returns — the help text sends admins here to see the result of
    // an assignment, so the selection has to survive the trip.
    await user.click(screen.getByRole("button", { name: "Table settings" }));
    await user.click(screen.getByRole("checkbox", { name: "Delivery Person" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(rowCheckbox("The Johnsons")).toBeChecked();
    expect(screen.getByRole("button", { name: "Assign delivery person (1)" })).toBeEnabled();
  });

  it("confirms before moving a family off the driver it already has", async () => {
    const user = userEvent.setup();
    const batchSpy = vi.spyOn(api, "adminBatchAssignFamilyDelivery").mockResolvedValue({ assigned_count: 1 });
    await renderWithAssignedFamily();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Assign delivery person (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Person"), "9");
    await user.click(screen.getByRole("button", { name: "Assign" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Some of these families are already assigned")).toBeInTheDocument();
    expect(confirm).toHaveTextContent("1 of 1 selected family is assigned to someone else and will be re-assigned.");
    expect(batchSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(batchSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Assign" }));
    const reopened = await screen.findByRole("alertdialog");
    await user.click(within(reopened).getByRole("button", { name: "Yes, assign" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_user_id: 9 });
    });
  });

  it("confirms with the unassign wording when clearing a driver", async () => {
    const user = userEvent.setup();
    const batchSpy = vi.spyOn(api, "adminBatchAssignFamilyDelivery").mockResolvedValue({ assigned_count: 1 });
    await renderWithAssignedFamily();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Assign delivery person (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Person"), "0");
    await user.click(screen.getByRole("button", { name: "Unassign" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family is assigned and will be unassigned.");
    await user.click(within(confirm).getByRole("button", { name: "Yes, unassign" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_user_id: 0 });
    });
  });

  it("sets the delivery method on the checked families in one request", async () => {
    const user = userEvent.setup();
    const methodSpy = vi.spyOn(api, "adminBatchSetFamilyDeliveryMethod").mockResolvedValue({ updated_count: 2 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(rowCheckbox("The Smiths"));
    expect(screen.getByRole("button", { name: "Set delivery method (2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Set delivery method (2)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Method"), "delivery");
    await user.click(screen.getByRole("button", { name: "Set" }));

    await waitFor(() => {
      expect(methodSpy).toHaveBeenCalledWith({ family_ids: [1, 2], delivery_method: "delivery" });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery method set for 2 families")).toBeInTheDocument();
    });
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
  });

  it("clearing the delivery method sends null", async () => {
    const user = userEvent.setup();
    const methodSpy = vi.spyOn(api, "adminBatchSetFamilyDeliveryMethod").mockResolvedValue({ updated_count: 1 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Set delivery method (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Method"), "none");
    await user.click(screen.getByRole("button", { name: "Set" }));

    await waitFor(() => {
      expect(methodSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_method: null });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery method cleared for 1 family")).toBeInTheDocument();
    });
  });

  it("confirms before changing a family that already has a delivery method", async () => {
    const user = userEvent.setup();
    const methodSpy = vi.spyOn(api, "adminBatchSetFamilyDeliveryMethod").mockResolvedValue({ updated_count: 1 });
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Johnsons", delivery_method: "pickup" })],
    });
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Set delivery method (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Method"), "delivery");
    await user.click(screen.getByRole("button", { name: "Set" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family has a different delivery method and will be changed.");
    expect(methodSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, set" }));

    await waitFor(() => {
      expect(methodSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_method: "delivery" });
    });
  });

  it("confirms before clearing a delivery method a family already has", async () => {
    const user = userEvent.setup();
    const methodSpy = vi.spyOn(api, "adminBatchSetFamilyDeliveryMethod").mockResolvedValue({ updated_count: 1 });
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Johnsons", delivery_method: "pickup" })],
    });
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Set delivery method (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Method"), "none");
    await user.click(screen.getByRole("button", { name: "Set" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family has a delivery method and will be cleared.");
    expect(methodSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, clear" }));

    await waitFor(() => {
      expect(methodSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_method: null });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery method cleared for 1 family")).toBeInTheDocument();
    });
  });

  it("sets the delivery schedule on the checked families in one request", async () => {
    const user = userEvent.setup();
    const scheduleSpy = vi.spyOn(api, "adminBatchSetFamilyDeliverySchedule").mockResolvedValue({ updated_count: 2 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(rowCheckbox("The Smiths"));
    expect(screen.getByRole("button", { name: "Set delivery schedule (2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Set delivery schedule (2)" }));
    await user.type(screen.getByLabelText("Delivery Date"), "2026-12-15");
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "morning");
    await user.click(screen.getByRole("button", { name: "Set" }));

    await waitFor(() => {
      expect(scheduleSpy).toHaveBeenCalledWith({ family_ids: [1, 2], delivery_date: "2026-12-15", delivery_time: "morning" });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery schedule set for 2 families")).toBeInTheDocument();
    });
  });

  it("clearing the delivery schedule sends nulls", async () => {
    const user = userEvent.setup();
    const scheduleSpy = vi.spyOn(api, "adminBatchSetFamilyDeliverySchedule").mockResolvedValue({ updated_count: 1 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Set delivery schedule (1)" }));
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "none");
    await user.click(screen.getByRole("button", { name: "Set" }));

    await waitFor(() => {
      expect(scheduleSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_date: null, delivery_time: null });
    });
    await waitFor(() => {
      expect(screen.getByText("Delivery schedule cleared for 1 family")).toBeInTheDocument();
    });
  });

  it("confirms before changing a family that already has a delivery schedule", async () => {
    const user = userEvent.setup();
    const scheduleSpy = vi.spyOn(api, "adminBatchSetFamilyDeliverySchedule").mockResolvedValue({ updated_count: 1 });
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Johnsons", delivery_date: "2026-12-14", delivery_time: "morning" })],
    });
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Set delivery schedule (1)" }));
    await user.type(screen.getByLabelText("Delivery Date"), "2026-12-15");
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "evening");
    await user.click(screen.getByRole("button", { name: "Set" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family has a different delivery schedule and will be changed.");
    expect(scheduleSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, set" }));

    await waitFor(() => {
      expect(scheduleSpy).toHaveBeenCalledWith({ family_ids: [1], delivery_date: "2026-12-15", delivery_time: "evening" });
    });
  });
});

/* ------------------------------------------------------------------ */
/* Bulk handed-off                                                     */
/* ------------------------------------------------------------------ */

describe("AdminFamilies — bulk handed-off", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  async function renderWithFamilies() {
    mockListApis();
    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
  }

  const rowCheckbox = (name: string) => screen.getByRole("checkbox", { name: `Select ${name}` });

  /** One family already handed off — the overwrite gates. */
  async function renderWithHandedOffFamily() {
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      families: [makeFamily({ id: 1, family_name: "The Johnsons", handed_off_at: "2026-12-14T09:00:00Z" })],
    });
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([mockDeliveryUser]);
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
  }

  it("marks the checked families handed off in one request", async () => {
    const user = userEvent.setup();
    const handedOffSpy = vi.spyOn(api, "adminBatchSetFamilyHandedOff").mockResolvedValue({ updated_count: 2 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(rowCheckbox("The Smiths"));
    expect(screen.getByRole("button", { name: "Mark handed off (2)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Mark handed off (2)" }));
    const picker = screen.getByLabelText("Handed Off") as HTMLInputElement;
    await user.clear(picker);
    await user.type(picker, "2026-12-15T14:30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(handedOffSpy).toHaveBeenCalledWith({
        family_ids: [1, 2],
        handed_off_at: expect.stringMatching(/^2026-12-15T14:30:00.*Z$/),
      });
    });
    await waitFor(() => {
      expect(screen.getByText("Handed off saved for 2 families")).toBeInTheDocument();
    });
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
  });

  it("clearing sends null", async () => {
    const user = userEvent.setup();
    const handedOffSpy = vi.spyOn(api, "adminBatchSetFamilyHandedOff").mockResolvedValue({ updated_count: 1 });
    await renderWithFamilies();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Mark handed off (1)" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => {
      expect(handedOffSpy).toHaveBeenCalledWith({ family_ids: [1], handed_off_at: null });
    });
    await waitFor(() => {
      expect(screen.getByText("Handed-off time cleared for 1 family")).toBeInTheDocument();
    });
  });

  it("confirms before changing a family that already has a handed-off time", async () => {
    const user = userEvent.setup();
    const handedOffSpy = vi.spyOn(api, "adminBatchSetFamilyHandedOff").mockResolvedValue({ updated_count: 1 });
    await renderWithHandedOffFamily();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Mark handed off (1)" }));
    const picker = screen.getByLabelText("Handed Off") as HTMLInputElement;
    await user.clear(picker);
    await user.type(picker, "2026-12-15T14:30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family has a different handed-off time and will be changed.");
    expect(handedOffSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, set" }));

    await waitFor(() => {
      expect(handedOffSpy).toHaveBeenCalledWith({
        family_ids: [1],
        handed_off_at: expect.stringMatching(/^2026-12-15T14:30:00.*Z$/),
      });
    });
  });

  it("confirms before clearing a handed-off time a family already has", async () => {
    const user = userEvent.setup();
    const handedOffSpy = vi.spyOn(api, "adminBatchSetFamilyHandedOff").mockResolvedValue({ updated_count: 1 });
    await renderWithHandedOffFamily();

    await user.click(rowCheckbox("The Johnsons"));
    await user.click(screen.getByRole("button", { name: "Mark handed off (1)" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("1 of 1 selected family has a handed-off time and will be cleared.");
    expect(handedOffSpy).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Yes, clear" }));

    await waitFor(() => {
      expect(handedOffSpy).toHaveBeenCalledWith({ family_ids: [1], handed_off_at: null });
    });
    await waitFor(() => {
      expect(screen.getByText("Handed-off time cleared for 1 family")).toBeInTheDocument();
    });
  });
});

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

describe("AdminFamilies — persisted view state", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("hydrates filters, sort, and pagination from storage", async () => {
    mockListApis();
    // 150 families at 50/page → page 3 is valid (no clamp refetch mid-test)
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({ ...mockListResponse, total: 150, page: 3, page_size: 50, total_pages: 3 });
    localStorage.setItem(
      "kim:listView:adminFamilies:filters",
      JSON.stringify({ verificationStatus: "rejected", searchName: "Johnson", sortField: "person_count" })
    );
    localStorage.setItem("kim:listView:adminFamilies:page", JSON.stringify({ page: 3, pageSize: 50 }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Filter + sort controls rehydrate
    expect(screen.getByLabelText("Verification status filter")).toHaveValue("rejected");
    expect(screen.getByLabelText("Filter by Family Name")).toHaveValue("Johnson");

    // And the hydrated view drives the list request
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(
        expect.objectContaining({ page: 3, page_size: 50, search_name: "Johnson", verification_status: "rejected", sort: "person_count" })
      );
    });
  });

  it("hydrates the delivery method filter and sort from storage", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryMethod: "unset", sortField: "-delivery_method" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Delivery method filter")).toHaveValue("unset");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ delivery_method: "unset", sort: "-delivery_method" }));
    });
  });

  it("hydrates the delivery person filter and sort from storage", async () => {
    mockListApis();
    localStorage.setItem(
      "kim:listView:adminFamilies:filters",
      JSON.stringify({ deliveryPerson: "assigned", sortField: "-delivery_user_name" })
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Delivery person filter")).toHaveValue("assigned");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(
        expect.objectContaining({ delivery_person: "assigned", sort: "-delivery_user_name" })
      );
    });
  });

  it("drops an invalid stored delivery person filter", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryPerson: "someone" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Delivery person filter")).toHaveValue("");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_person).toBeUndefined();
    });
  });

  it("hydrates valid stored delivery date bounds and drops invalid ones", async () => {
    mockListApis();
    localStorage.setItem(
      "kim:listView:adminFamilies:filters",
      JSON.stringify({ deliveryDateFrom: "2026-12-15", deliveryDateTo: "2026-02-30" })
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_date_from).toBe("2026-12-15");
      expect(lastCall?.delivery_date_to).toBeUndefined();
    });

    cleanup();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryDateFrom: "bogus", deliveryDateTo: "15/12/2026" }));
    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_date_from).toBeUndefined();
      expect(lastCall?.delivery_date_to).toBeUndefined();
    });
  });

  it("drops a stale delivery person id once the delivery users dropdown loads", async () => {
    mockListApis(); // only delivery user id 7 exists — 4242 is gone (soft-deleted)
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryPerson: "4242" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    // The stale id is dropped instead of sitting blank with an invisible active filter
    await waitFor(() => {
      expect(screen.getByLabelText("Delivery person filter")).toHaveValue("");
    });
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_person).toBeUndefined();
    });
  });

  it("keeps a valid saved delivery person id", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryPerson: "7" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Delivery person filter")).toHaveValue("7");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_person: "7" }));
    });
  });

  it("keeps a saved delivery person id when the delivery users fetch fails", async () => {
    vi.spyOn(api, "adminListFamilies").mockResolvedValue(mockListResponse);
    vi.spyOn(api, "adminListDeletedFamilies").mockResolvedValue(mockDeletedResponse);
    vi.spyOn(api, "adminGetReferrersDropdown").mockResolvedValue([mockReferrer]);
    vi.spyOn(api, "adminGetUsersDropdown").mockRejectedValue(new Error("boom"));
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryPerson: "7" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    // An error is not evidence the person is gone: the filter survives and
    // renders as an explicit option instead of sitting blank
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ delivery_person: "7" }));
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Delivery person filter")).toHaveValue("7");
    });
    expect(
      within(screen.getByLabelText("Delivery person filter") as HTMLElement).getByRole("option", { name: "Delivery people unavailable" })
    ).toBeInTheDocument();
  });

  it("drops an invalid stored delivery method filter", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryMethod: "curbside" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Delivery method filter")).toHaveValue("");
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListFamilies).mock.lastCall?.[0];
      expect(lastCall?.delivery_method).toBeUndefined();
    });
  });

  it("hydrates the deleted tab from storage", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:tab", JSON.stringify("deleted"));

    wrap(<AdminFamilies />);

    // The deleted endpoint (not the active one) backs the list
    await waitFor(() => {
      expect(api.adminListDeletedFamilies).toHaveBeenCalled();
    });
    expect(api.adminListFamilies).not.toHaveBeenCalled();
  });

  it("sends the delivery person filter and sort to the deleted list", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:tab", JSON.stringify("deleted"));
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ deliveryPerson: "7", sortField: "-delivery_user_name" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(api.adminListDeletedFamilies).toHaveBeenCalledWith(
        expect.objectContaining({ delivery_person: "7", sort: "-delivery_user_name" })
      );
    });
    expect(api.adminListFamilies).not.toHaveBeenCalled();
  });

  it("delivery person header sorts the deleted list", async () => {
    const user = userEvent.setup();
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:tab", JSON.stringify("deleted"));
    // Delivery Person column is hidden by default — seed column visibility
    localStorage.setItem(
      "kim:columns:adminFamilies",
      JSON.stringify(["display_id", "family_name", "family_wish", "contact_name", "referrer_id", "delivery"])
    );

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Gones")).toBeInTheDocument();
    });

    const sortButton = () => screen.getByRole("button", { name: /Delivery Person/ });
    await user.click(sortButton());
    await waitFor(() => {
      expect(api.adminListDeletedFamilies).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "delivery_user_name" }));
    });
    expect(sortButton()).toHaveTextContent("↑");
  });

  it("persists filter edits to storage", async () => {
    mockListApis();
    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Search families and people"), "bed");

    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual(expect.objectContaining({ search: "bed" }));
  });

  it("falls back to defaults for malformed stored data", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", "{not json");
    localStorage.setItem("kim:listView:adminFamilies:page", "oops");
    localStorage.setItem("kim:listView:adminFamilies:tab", JSON.stringify("bogus"));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Verification status filter")).toHaveValue("");
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ page: 1, page_size: 20 }));
    });
  });

  it("Clear filters resets the saved view but keeps the page size", async () => {
    mockListApis();
    // 101 families at 50/page → page 2 is valid (no clamp refetch mid-test)
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({ ...mockListResponse, total: 101, page: 2, page_size: 50, total_pages: 3 });
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ verificationStatus: "rejected", search: "old" }));
    localStorage.setItem("kim:listView:adminFamilies:page", JSON.stringify({ page: 2, pageSize: 50 }));

    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Non-default view → the clear button is visible
    const user = userEvent.setup();
    const clear = screen.getByRole("button", { name: "Clear filters" });
    await user.click(clear);

    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:filters")!)).toEqual({
      search: "",
      searchName: "",
      searchContact: "",
      searchPhone: "",
      searchAddress: "",
      searchWish: "",
      searchDisplayId: "",
      minPersonCount: "",
      maxPersonCount: "",
      verificationStatus: "",
      approvalStatus: "",
      cashOnly: "",
      deliveryMethod: "",
      deliveryPerson: "",
      deliveryDateFrom: "",
      deliveryDateTo: "",
      deliveryTime: "",
      handedOff: "",
      handedOffFrom: "",
      handedOffTo: "",
      sortField: null,
      newestFirst: false,
    });
    // The page goes back to 1 (the result set widened); the page size is a
    // display preference, so the picked 50 survives the reset.
    expect(JSON.parse(localStorage.getItem("kim:listView:adminFamilies:page")!)).toEqual({ page: 1, pageSize: 50 });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    });
  });

  it("does not treat a non-default page size as a non-default view", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:page", JSON.stringify({ page: 1, pageSize: 50 }));

    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // Only the size differs — nothing for "Clear filters" to reset, so it
    // stays hidden instead of sitting there as a no-op.
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("hides Clear filters while the view is at defaults", async () => {
    mockListApis();
    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("clamps a stale persisted page to the last page", async () => {
    mockListApis();
    vi.spyOn(api, "adminListFamilies").mockResolvedValue({
      ...mockListResponse,
      total: 48,
      page_size: 20,
      total_pages: 3,
    });
    localStorage.setItem("kim:listView:adminFamilies:page", JSON.stringify({ page: 99, pageSize: 20 }));

    wrap(<AdminFamilies />);

    // The stale page goes out first (empty slice from the server)…
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ page: 99, page_size: 20 }));
    });
    // …then the clamp refetches the last valid page
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ page: 3, page_size: 20 }));
    });
  });

  it("drops invalid stored numeric filters (a negative/NaN value would 422 the request)", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ minPersonCount: "-5", maxPersonCount: "abc" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(
        expect.objectContaining({ min_person_count: undefined, max_person_count: undefined })
      );
    });
    // type="number" inputs resolve to null when empty (jest-dom)
    expect(screen.getByLabelText("Minimum people")).toHaveValue(null);
    expect(screen.getByLabelText("Maximum people")).toHaveValue(null);
  });

  it("keeps a valid stored numeric filter", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminFamilies:filters", JSON.stringify({ minPersonCount: "2" }));

    wrap(<AdminFamilies />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Minimum people")).toHaveValue(2);
    await waitFor(() => {
      expect(api.adminListFamilies).toHaveBeenCalledWith(expect.objectContaining({ min_person_count: 2 }));
    });
  });

  it("does not send a live-typed negative min people (a negative/NaN value would 422 the request)", async () => {
    const user = userEvent.setup();
    // Auto-advance time so the 1000ms debounce fires quickly
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      mockListApis();
      const listSpy = vi.mocked(api.adminListFamilies).mockResolvedValue(mockListResponse);

      wrap(<AdminFamilies />);
      await waitFor(() => {
        expect(screen.getByText("The Johnsons")).toBeInTheDocument();
      });

      const minInput = screen.getByLabelText("Minimum people");
      // "-5" is typeable into the number input (min only constrains the
      // stepper) — the old code would have sent min_person_count=-5 and 422'd.
      await user.type(minInput, "-5");
      // …then a valid value so a debounced refetch actually fires (an
      // unchanged query key wouldn't re-invoke the API).
      await user.clear(minInput);
      await user.type(minInput, "3");

      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ min_person_count: 3 }));
      });
      // No call ever carried a negative (or otherwise invalid) min count
      for (const call of listSpy.mock.calls) {
        const minCount = call[0]?.min_person_count;
        if (minCount !== undefined) expect(minCount).toBeGreaterThanOrEqual(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("cycles ID column sort display_id asc → desc → cleared on header click", async () => {
    const user = userEvent.setup();
    mockListApis();
    wrap(<AdminFamilies />);
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    const idButton = () => screen.getByRole("button", { name: /Sort by ID/ });
    const lastSort = () => {
      const calls = (api.adminListFamilies as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0]?.sort;
    };
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBe("display_id"));
    expect(idButton()).toHaveTextContent("↑");
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBe("-display_id"));
    expect(idButton()).toHaveTextContent("↓");
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBeUndefined());
    expect(idButton()).toHaveTextContent("⇅");
  });

  it("sends display_id while the ID filter has a value and drops it once cleared", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const lastParams = () => {
      const calls = (api.adminListFamilies as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0];
    };
    try {
      mockListApis();
      wrap(<AdminFamilies />);
      await waitFor(() => {
        expect(screen.getByText("The Johnsons")).toBeInTheDocument();
      });
      await user.type(screen.getByLabelText("Filter by ID"), "3-2");
      await waitFor(() => expect(lastParams()?.display_id).toBe("3-2"));
      await user.clear(await screen.findByLabelText("Filter by ID"));
      await waitFor(() => expect(lastParams()?.display_id).toBeUndefined());
    } finally {
      vi.useRealTimers();
    }
  });

  it("print delivery slips navigates to the delivery slips filtered to the selection", async () => {
    const user = userEvent.setup();
    mockListApis();
    wrapWithSlipRoutes();
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Print delivery slips (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Print packing slips (0)" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Select all families on this page" }));
    await user.click(screen.getByRole("button", { name: "Print delivery slips (2)" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/delivery-slips?family_ids=1,2");
  });

  it("print packing slips navigates to the packing slips filtered to the selection", async () => {
    const user = userEvent.setup();
    mockListApis();
    wrapWithSlipRoutes();
    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("checkbox", { name: "Select The Johnsons" }));
    await user.click(screen.getByRole("checkbox", { name: "Select The Smiths" }));
    await user.click(screen.getByRole("button", { name: "Print packing slips (2)" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/packing-slips?family_ids=1,2");
  });
});
