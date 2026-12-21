import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import {
  adminClaimSponsors,
  adminWishes,
  adminZeffyPendingClaims,
  auth,
  donorCart,
  donorClaim,
  donorClaims,
  familyWishList,
  publicFamilies,
  thankYouDonors,
} from "../lib/queryKeys";
import { formatDateTime } from "../lib/utils";
import { headerUser } from "../test/fixtures";
import type { AdminClaim, AdminClaimsResponse } from "../types";
import AdminSponsorships from "./AdminSponsorships";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const makeQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (queryClient: QueryClient = makeQueryClient()) => {
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/sponsorships"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <AdminSponsorships />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function makeClaim(overrides: Partial<AdminClaim> = {}): AdminClaim {
  return {
    id: 1,
    family: { id: 5, display_id: "2-1", bio: null, person_count: 2, min_age: 5, max_age: 10, deleted: false },
    family_name: "The Example Family",
    commitment_type: "gifts",
    payment_status: "paid",
    notes: null,
    created_at: "2025-11-01T00:00:00Z",
    fulfilled_at: null,
    paid_at: null,
    payment_expires_at: null,
    zeffy_payment_id: null,
    includes_groceries: false,
    donor_user_id: 1,
    donor_display_name: "Alice",
    donor_email: "alice@example.com",
    deleted_at: null,
    ...overrides,
  };
}

const listWith = (...claims: AdminClaim[]): AdminClaimsResponse => ({
  claims,
  total: claims.length,
  page: 1,
  page_size: 50,
  total_pages: claims.length > 0 ? 1 : 0,
});

const emptyList: AdminClaimsResponse = { claims: [], total: 0, page: 1, page_size: 50, total_pages: 0 };

// The Email column is hidden by default — these tests anchor rows on donor
// email, so opt in explicitly. The default view is covered by the screenshot
// capture and the e2e suite.
const showAllColumns = () =>
  localStorage.setItem(
    "kim:columns:adminSponsorships",
    JSON.stringify(["donor_name", "donor_email", "family_id", "family_name", "commitment", "sponsorship_status"])
  );

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("AdminSponsorships", () => {
  beforeEach(showAllColumns);
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("renders active and cancelled rows with donor name, family, status and the right action", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(
        makeClaim({ id: 1, donor_email: "alice@example.com", deleted_at: null }),
        makeClaim({
          id: 2,
          donor_display_name: "Bob",
          donor_email: "bob@example.com",
          commitment_type: "cash",
          payment_status: "pending",
          family: { id: 6, display_id: "2-2", bio: null, person_count: 3, min_age: 1, max_age: 7, deleted: false },
          family_name: "The Other Family",
          deleted_at: "2025-12-01T09:00:00Z",
        })
      )
    );

    wrap();

    // Active gift row: donor name + Active status + View link
    const aliceRow = (await screen.findByText("alice@example.com")).closest("tr")!;
    expect(aliceRow).toHaveTextContent("Alice");
    expect(aliceRow).toHaveTextContent("2-1");
    expect(aliceRow).toHaveTextContent("The Example Family");
    expect(aliceRow).toHaveTextContent("Active");
    expect(within(aliceRow).getByRole("link", { name: "View" })).toHaveAttribute("href", "/donor/claims/1");
    // Display ID parts link to the referrer's families and the family's people
    expect(within(aliceRow).getByRole("link", { name: "2" })).toHaveAttribute("href", "/admin/referrers/2/families");
    expect(within(aliceRow).getByRole("link", { name: "1" })).toHaveAttribute("href", "/admin/families/5/people");

    // Cancelled cash row: donor name + cancellation date + Unpaid + Restore button
    const bobRow = screen.getByText("bob@example.com").closest("tr")!;
    expect(bobRow).toHaveTextContent("Bob");
    expect(bobRow).toHaveTextContent("2-2");
    expect(bobRow).toHaveTextContent("The Other Family");
    expect(bobRow).toHaveTextContent("Unpaid");
    expect(bobRow).toHaveTextContent(`Cancelled ${formatDateTime("2025-12-01T09:00:00Z")}`);
    expect(within(bobRow).getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(within(bobRow).queryByRole("link", { name: "View" })).not.toBeInTheDocument();
  });

  it('shows the raw family ID when the family is non-enumerable (display ID "0")', async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(
        makeClaim({ id: 1, family: { id: 9, display_id: "0", bio: null, person_count: 2, min_age: 5, max_age: 10, deleted: false } })
      )
    );

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    expect(row).toHaveTextContent("#9");
  });

  it("shows the empty state when nothing matches", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(emptyList);

    wrap();

    await waitFor(() => {
      expect(screen.getByText("No sponsorships.")).toBeInTheDocument();
    });
  });

  it("the status filter passes the status param to the API", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(emptyList);

    wrap();

    // Wait for the page to finish loading (the select only renders after that)
    await screen.findByRole("combobox", { name: "Sponsorship status filter" });
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));

    // "All" is the default and sends no status param at all — narrowing `active`
    // makes it the only view that shows every row, so it must stay the default.
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined }));

    await user.selectOptions(screen.getByRole("combobox", { name: "Sponsorship status filter" }), "cancelled");
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: "cancelled" }));
    });
  });

  it("the Fulfilled option passes the fulfilled status param", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(emptyList);

    wrap();
    await screen.findByRole("combobox", { name: "Sponsorship status filter" });

    await user.selectOptions(screen.getByRole("combobox", { name: "Sponsorship status filter" }), "fulfilled");
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ status: "fulfilled" }));
    });
  });

  it("clicking a column header cycles sort (asc → desc → clear) and passes the sort param", async () => {
    const user = userEvent.setup();
    // A non-empty list: the table only renders headers when there are rows.
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));

    wrap();

    // Each sort change is a new query key, so the refetch goes through the page
    // spinner and the header unmounts — re-acquire it before the next click.
    let header = await screen.findByRole("button", { name: "Sort by Donor" });
    expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: undefined }));

    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "donor_display_name" }));
    });

    header = await screen.findByRole("button", { name: "Sort by Donor, ascending" });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-donor_display_name" }));
    });

    header = await screen.findByRole("button", { name: "Sort by Donor, descending" });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: undefined }));
    });
  });

  it("the Status column sorts by the derived lifecycle rank", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));

    wrap();
    await user.click(await screen.findByRole("button", { name: "Sort by Status" }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "sponsorship_status" }));
    });
  });

  it("passes the debounced search to the API", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValueOnce(emptyList).mockResolvedValue(emptyList);

      wrap();

      await waitFor(() => {
        expect(listSpy).toHaveBeenCalledTimes(1);
      });
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined, page: 1 }));

      await user.type(screen.getByLabelText("Donor name, email or family name"), "test");
      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: "test", page: 1 }));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("restore is enabled for unpaid cash claims and disabled with a reason otherwise", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(
        makeClaim({ id: 1, commitment_type: "cash", payment_status: "pending", deleted_at: "2025-12-01T09:00:00Z" }),
        makeClaim({ id: 2, commitment_type: "gifts", deleted_at: "2025-12-01T09:00:00Z" }),
        makeClaim({
          id: 3,
          commitment_type: "cash",
          payment_status: "paid",
          paid_at: "2025-11-20T00:00:00Z",
          deleted_at: "2025-12-01T09:00:00Z",
        })
      )
    );

    wrap();

    const rows = await screen.findAllByRole("button", { name: "Restore" });
    expect(rows).toHaveLength(3);

    expect(rows[0]).toBeEnabled();
    expect(rows[1]).toBeDisabled();
    expect(rows[1]).toHaveAttribute("title", "Gift sponsorships cannot be restored");
    expect(rows[2]).toBeDisabled();
    expect(rows[2]).toHaveAttribute("title", "Paid sponsorships cannot be restored");
  });

  it("restore: confirm calls the API, toasts, and the list refetches", async () => {
    const user = userEvent.setup();
    const queryClient = makeQueryClient();
    // A cached wish-list query for the claim's family — restore must invalidate it
    // (and only it: a control family stays fresh)
    await queryClient.prefetchQuery({ queryKey: familyWishList(5), queryFn: async () => ({ id: 5 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: familyWishList(999), queryFn: async () => ({ id: 999 }), staleTime: Infinity });
    vi.spyOn(api, "adminListClaims")
      .mockResolvedValueOnce(
        listWith(makeClaim({ id: 1, commitment_type: "cash", payment_status: "pending", deleted_at: "2025-12-01T09:00:00Z" }))
      )
      .mockResolvedValue(emptyList);
    const restoreSpy = vi
      .spyOn(api, "adminRestoreClaim")
      .mockResolvedValue(makeClaim({ id: 1, commitment_type: "cash", payment_status: "pending" }));

    wrap(queryClient);

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Restore" }));

    // Confirmation dialog names the family and both failure modes
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("The Example Family");
    expect(dialog).toHaveTextContent("If the family was sponsored or deleted in the meantime, the restore will fail.");

    await user.click(within(dialog).getByRole("button", { name: "Restore" }));

    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(restoreSpy).toHaveBeenCalledWith(1);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Sponsorship The Example Family restored");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    // Wish list of the restored family invalidated, unrelated family untouched
    expect(queryClient.getQueryState(familyWishList(5))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(familyWishList(999))?.isInvalidated).toBe(false);
    // Refetched list is empty
    await waitFor(() => {
      expect(screen.getByText("No sponsorships.")).toBeInTheDocument();
    });
  });

  it("restore: cancel closes the dialog without calling the API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(makeClaim({ id: 1, commitment_type: "cash", payment_status: "pending", deleted_at: "2025-12-01T09:00:00Z" }))
    );
    const restoreSpy = vi.spyOn(api, "adminRestoreClaim").mockResolvedValue(makeClaim({}));

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Restore" }));

    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(restoreSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("alice@example.com")).toBeInTheDocument();
  });

  it("offers Mark fulfilled on active sponsorships and gates it on the payment and family", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(
        // 1: active gift sponsorship — fulfillable
        makeClaim({ id: 1, donor_email: "gift@example.com", commitment_type: "gifts", payment_status: "paid" }),
        // 2: active unpaid cash — offered, but blocked until the payment lands
        makeClaim({ id: 2, donor_email: "unpaid@example.com", commitment_type: "cash", payment_status: "pending", paid_at: null }),
        // 3: active paid cash — fulfillable
        makeClaim({
          id: 3,
          donor_email: "paid@example.com",
          commitment_type: "cash",
          payment_status: "paid",
          paid_at: "2025-11-20T00:00:00Z",
        }),
        // 4: already fulfilled — the status column says so, no button
        makeClaim({ id: 4, donor_email: "done@example.com", fulfilled_at: "2025-12-10T00:00:00Z" }),
        // 5: cancelled — Restore is the only action
        makeClaim({ id: 5, donor_email: "cancelled@example.com", deleted_at: "2025-12-01T09:00:00Z" }),
        // 6: family deleted out from under the claim — the endpoint 404s it
        makeClaim({
          id: 6,
          donor_email: "orphan@example.com",
          family: { id: 8, display_id: "2-4", bio: null, person_count: 2, min_age: 5, max_age: 10, deleted: true },
        })
      )
    );

    wrap();

    await screen.findAllByRole("button", { name: "Mark fulfilled" });

    const rowFor = (email: string) => screen.getByText(email).closest("tr")!;
    const fulfillButton = (email: string) => within(rowFor(email)).queryByRole("button", { name: "Mark fulfilled" });

    expect(fulfillButton("gift@example.com")).toBeEnabled();
    expect(fulfillButton("paid@example.com")).toBeEnabled();
    expect(fulfillButton("unpaid@example.com")).toBeDisabled();
    expect(fulfillButton("unpaid@example.com")).toHaveAttribute("title", "Record the payment before fulfilling a cash sponsorship");

    // Already fulfilled, cancelled and family-deleted rows offer no button —
    // they keep whatever action their state does call for
    expect(fulfillButton("done@example.com")).not.toBeInTheDocument();
    expect(fulfillButton("cancelled@example.com")).not.toBeInTheDocument();
    expect(fulfillButton("orphan@example.com")).not.toBeInTheDocument();
    expect(within(rowFor("done@example.com")).getByRole("link", { name: "View" })).toBeInTheDocument();
    expect(within(rowFor("orphan@example.com")).getByRole("link", { name: "View" })).toBeInTheDocument();
    expect(within(rowFor("cancelled@example.com")).getByRole("button", { name: "Restore" })).toBeInTheDocument();
  });

  it("fulfill: confirm calls the API, toasts, and invalidates the gift side effects", async () => {
    const user = userEvent.setup();
    const queryClient = makeQueryClient();
    // Everything the fulfillment touches: the wish queries the gift stamping
    // feeds, the thank-you list, the fulfilled family's wish list, and the
    // donor-side claim views. Plus one unrelated family's wish list, which must
    // stay fresh.
    await queryClient.prefetchQuery({ queryKey: adminWishes, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: thankYouDonors, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: familyWishList(5), queryFn: async () => ({ id: 5 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: familyWishList(999), queryFn: async () => ({ id: 999 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaims, queryFn: async () => [], staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaim(1), queryFn: async () => ({ id: 1 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaim(2), queryFn: async () => ({ id: 2 }), staleTime: Infinity });
    vi.spyOn(api, "adminListClaims")
      .mockResolvedValueOnce(listWith(makeClaim({ id: 1, commitment_type: "gifts", payment_status: "paid" })))
      .mockResolvedValue(emptyList);
    const fulfillSpy = vi
      .spyOn(api, "donorFulfillClaim")
      .mockResolvedValue(makeClaim({ id: 1, commitment_type: "gifts", payment_status: "paid", fulfilled_at: "2025-12-10T00:00:00Z" }));

    wrap(queryClient);

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Mark fulfilled" }));

    // Confirmation names the family and warns about the wish stamping
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("The Example Family");
    expect(dialog).toHaveTextContent("The family's wishes will also be marked as received today.");

    await user.click(within(dialog).getByRole("button", { name: "Yes, fulfill" }));

    expect(fulfillSpy).toHaveBeenCalledTimes(1);
    expect(fulfillSpy).toHaveBeenCalledWith(1);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Sponsorship The Example Family marked as fulfilled");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    // Wish list of the fulfilled family (and the wish lists the gift stamping
    // touches) invalidated, an unrelated family untouched
    expect(queryClient.getQueryState(familyWishList(5))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(familyWishList(999))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(adminWishes)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(thankYouDonors)?.isInvalidated).toBe(true);
    // The donor-side views too (the acting admin may be the donor), and only
    // the fulfilled claim's detail
    expect(queryClient.getQueryState(donorClaims)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(donorClaim(1))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(donorClaim(2))?.isInvalidated).toBe(false);
    // Refetched list is empty
    await waitFor(() => {
      expect(screen.getByText("No sponsorships.")).toBeInTheDocument();
    });
  });

  it("fulfill: a cash sponsorship is confirmed without the wish-listing warning", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListClaims").mockResolvedValue(
      listWith(makeClaim({ id: 1, commitment_type: "cash", payment_status: "paid", paid_at: "2025-11-20T00:00:00Z" }))
    );
    vi.spyOn(api, "donorFulfillClaim").mockResolvedValue(
      makeClaim({ id: 1, commitment_type: "cash", payment_status: "paid", paid_at: "2025-11-20T00:00:00Z" })
    );

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Mark fulfilled" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("This indicates the cash has been received by the organization.");
    expect(dialog).not.toHaveTextContent("wishes");
  });

  it("fulfill: cancel closes the dialog without calling the API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    const fulfillSpy = vi.spyOn(api, "donorFulfillClaim").mockResolvedValue(makeClaim({}));

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Mark fulfilled" }));

    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(fulfillSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("alice@example.com")).toBeInTheDocument();
  });

  it("change donor: pick, warning confirm, calls the API and invalidates donor-keyed queries", async () => {
    const user = userEvent.setup();
    const queryClient = makeQueryClient();
    await queryClient.prefetchQuery({ queryKey: adminClaimSponsors, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: adminWishes, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: adminZeffyPendingClaims, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaims, queryFn: async () => [], staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaim(1), queryFn: async () => ({ id: 1 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorClaim(2), queryFn: async () => ({ id: 2 }), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: donorCart, queryFn: async () => ({}), staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: publicFamilies, queryFn: async () => [], staleTime: Infinity });
    await queryClient.prefetchQuery({ queryKey: familyWishList(5), queryFn: async () => ({}), staleTime: Infinity });
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim({ id: 1 })));
    const dropdownSpy = vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([
      { id: 1, display_name: "Alice" },
      { id: 7, display_name: "Carol" },
    ]);
    const reassignSpy = vi.spyOn(api, "adminReassignClaimDonor").mockResolvedValue(makeClaim({ id: 1, donor_user_id: 7 }));

    wrap(queryClient);

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Change donor" }));

    // Picker: current donor excluded, warning shown, confirm disabled until a pick
    const select = await screen.findByRole("combobox", { name: "New donor" });
    expect(dropdownSpy).toHaveBeenCalledWith("admin,referrer,purchaser,donor");
    expect(screen.getByRole("alert")).toHaveTextContent("Warning:");
    expect(within(select).queryByRole("option", { name: "Alice" })).not.toBeInTheDocument();
    await user.selectOptions(select, "7");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    // Second step: explicit warning naming both donors
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("from Alice to Carol");
    expect(dialog).toHaveTextContent("cannot be undone except by moving it again");
    await user.click(within(dialog).getByRole("button", { name: "Yes, change donor" }));

    expect(reassignSpy).toHaveBeenCalledTimes(1);
    expect(reassignSpy).toHaveBeenCalledWith(1, 7);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Sponsorship The Example Family moved to Carol");
    });
    expect(queryClient.getQueryState(adminClaimSponsors)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(adminWishes)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(adminZeffyPendingClaims)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(donorClaims)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(donorClaim(1))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(donorClaim(2))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(donorCart)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(publicFamilies)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(familyWishList(5))?.isInvalidated).toBe(true);
  });

  it("change donor: a failed reassignment surfaces the error instead of the success toast", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim({ id: 1 })));
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([{ id: 7, display_name: "Carol" }]);
    vi.spyOn(api, "adminReassignClaimDonor").mockRejectedValue(new Error("Gift sponsorship limit reached"));

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Change donor" }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "New donor" }), "7");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, change donor" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Gift sponsorship limit reached");
    });
    expect(screen.queryByText(/moved to Carol/)).not.toBeInTheDocument();
  });

  it("change donor: a donor-list load failure shows an error and holds the picker", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    vi.spyOn(api, "adminGetUsersDropdown").mockRejectedValue(new Error("boom"));

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await userEvent.setup().click(within(row).getByRole("button", { name: "Change donor" }));

    await waitFor(() => {
      expect(screen.getByText(/Couldn.t load donors/)).toBeInTheDocument();
    });
    expect(screen.queryByRole("combobox", { name: "New donor" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("change donor: backing out of the warning returns to the picker without calling the API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    vi.spyOn(api, "adminGetUsersDropdown").mockResolvedValue([{ id: 7, display_name: "Carol" }]);
    const reassignSpy = vi.spyOn(api, "adminReassignClaimDonor").mockResolvedValue(makeClaim({}));

    wrap();

    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Change donor" }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "New donor" }), "7");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go back" }));

    expect(screen.getByRole("combobox", { name: "New donor" })).toBeInTheDocument();
    expect(reassignSpy).not.toHaveBeenCalled();
  });

  it("change donor: cancelled rows offer no change-donor action", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim({ id: 1, deleted_at: "2025-12-01T09:00:00Z" })));
    wrap();
    const row = (await screen.findByText("alice@example.com")).closest("tr")!;
    expect(within(row).queryByRole("button", { name: "Change donor" })).not.toBeInTheDocument();
  });
});

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

describe("AdminSponsorships — persisted view state", () => {
  beforeEach(showAllColumns);
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("hydrates status filter and page from storage", async () => {
    // total 150 at 100/page → the saved page 2 is valid (no clamp refetch mid-test)
    vi.spyOn(api, "adminListClaims").mockResolvedValue({ ...listWith(makeClaim()), total: 150 });
    localStorage.setItem("kim:listView:adminSponsorships:filters", JSON.stringify({ status: "cancelled" }));
    localStorage.setItem("kim:listView:adminSponsorships:page", JSON.stringify({ page: 2, pageSize: 100 }));

    wrap();

    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("Sponsorship status filter")).toHaveValue("cancelled");

    await waitFor(() => {
      expect(api.adminListClaims).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled", page: 2, page_size: 100 }));
    });
  });

  it("Clear filters resets the saved view but keeps the page size", async () => {
    // total 300 at 100/page → the saved page 3 is valid (no clamp refetch mid-test)
    vi.spyOn(api, "adminListClaims").mockResolvedValue({ ...listWith(makeClaim()), total: 300 });
    localStorage.setItem(
      "kim:listView:adminSponsorships:filters",
      JSON.stringify({ status: "active", search: "old", sortField: "-family_name" })
    );
    localStorage.setItem("kim:listView:adminSponsorships:page", JSON.stringify({ page: 3, pageSize: 100 }));

    wrap();
    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(JSON.parse(localStorage.getItem("kim:listView:adminSponsorships:filters")!)).toEqual({
      status: "",
      search: "",
      displayId: "",
      familyName: "",
      sortField: "",
    });
    // Page back to 1, picked page size kept (a display preference, not part of the view).
    expect(JSON.parse(localStorage.getItem("kim:listView:adminSponsorships:page")!)).toEqual({ page: 1, pageSize: 100 });
  });

  it("hydrates a stored sort", async () => {
    vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    localStorage.setItem("kim:listView:adminSponsorships:filters", JSON.stringify({ sortField: "-display_id" }));

    wrap();
    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();

    await waitFor(() => {
      expect(api.adminListClaims).toHaveBeenCalledWith(expect.objectContaining({ sort: "-display_id" }));
    });
    expect(screen.getByRole("button", { name: "Sort by Family ID, descending" })).toBeInTheDocument();
  });

  it("drops a stored sort field the backend does not know", async () => {
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    localStorage.setItem("kim:listView:adminSponsorships:filters", JSON.stringify({ sortField: "bogus" }));

    wrap();
    expect(await screen.findByText("alice@example.com")).toBeInTheDocument();

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: undefined }));
    });
  });

  it("cycles the Family ID column sort by display_id and filters by it", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    try {
      wrap();
      expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
      const familyIdButton = () => screen.getByRole("button", { name: /Sort by Family ID/ });
      await user.click(familyIdButton());
      await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "display_id" })));
      expect(familyIdButton()).toHaveTextContent("↑");
      await user.type(screen.getByLabelText("Filter by Family ID"), "2-1");
      await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ display_id: "2-1" })));
    } finally {
      vi.useRealTimers();
    }
  });

  it("sorts and filters by Family Name", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const listSpy = vi.spyOn(api, "adminListClaims").mockResolvedValue(listWith(makeClaim()));
    try {
      wrap();
      expect(await screen.findByText("alice@example.com")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /Sort by Family Name/ }));
      await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "family_name" })));
      await user.type(screen.getByLabelText("Filter by Family Name"), "Example");
      await waitFor(() => expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ family_name: "Example" })));
    } finally {
      vi.useRealTimers();
    }
  });
});
