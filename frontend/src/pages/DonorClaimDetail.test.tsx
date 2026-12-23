import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import type { FamilyClaimDetail } from "../types";
import DonorClaimDetail from "./DonorClaimDetail";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const mockDonorUser = {
  id: 4,
  email: "donor@example.com",
  role: "donor" as const,
  display_name: "Alice Donor",
  referrer_id: null,
  family_id: null,
  created_at: "2025-01-01T00:00:00Z",
};

const mockAdminUser = {
  id: 99,
  email: "admin@example.com",
  role: "admin" as const,
  display_name: "Admin",
  referrer_id: null,
  family_id: null,
  created_at: "2025-01-01T00:00:00Z",
};

const mockClaim: FamilyClaimDetail = {
  id: 1,
  family: {
    id: 5,
    display_id: "2-1",
    bio: "Board game fans",
    person_count: 2,
    min_age: 5,
    max_age: 10,
    deleted: false,
  },
  commitment_type: "gifts",
  payment_status: "paid",
  notes: "Please wrap gifts",
  created_at: "2025-11-01T00:00:00Z",
  fulfilled_at: null,
  paid_at: null,
  payment_expires_at: null,
  zeffy_payment_id: null,
  includes_groceries: false,
  donor_user_id: 4,
  donor_display_name: "Alice Donor",
  family_wish: {
    id: 10,
    display_id: null,
    type: "family",
    description: "Family outing",
    size: null,
    color: null,
  },
  people: [
    {
      display_id: "3-2-1",
      given_name: "Sam",
      role: "son",
      age: 8,
      note: null,
      wishes: [
        {
          id: 11,
          display_id: null,
          type: "practical",
          description: "Socks",
          size: "S",
          color: null,
        },
      ],
    },
  ],
};

function renderClaim(user: typeof mockDonorUser | typeof mockAdminUser, claim: FamilyClaimDetail = mockClaim) {
  vi.spyOn(api, "fetchCurrentUser").mockResolvedValue(user);
  vi.spyOn(api, "donorGetClaim").mockResolvedValue(claim);
  vi.spyOn(api, "listDeadlines").mockResolvedValue({ deadlines: [] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={["/donor/claims/1"]}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ToastContainer>
            <Routes>
              <Route path="/donor/claims/:id" element={<DonorClaimDetail />} />
            </Routes>
          </ToastContainer>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

async function openActionsMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "More actions" }));
}

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("DonorClaimDetail", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("an orphaned claim (family soft-deleted) renders with a Family #id heading", async () => {
    const orphan: FamilyClaimDetail = {
      ...mockClaim,
      family: {
        ...mockClaim.family,
        display_id: "0",
        bio: "Board game fans",
        person_count: 0,
        min_age: null,
        max_age: null,
        deleted: true,
      },
      family_wish: null,
      people: [],
    };

    renderClaim(mockAdminUser, orphan);

    expect(await screen.findByRole("heading", { name: "Family #5" })).toBeInTheDocument();
  });

  it("shows a deleted-family notice instead of a bare empty list", async () => {
    const orphan: FamilyClaimDetail = {
      ...mockClaim,
      family: { ...mockClaim.family, display_id: "0", person_count: 0, min_age: null, max_age: null, deleted: true },
      family_wish: null,
      people: [],
    };

    renderClaim(mockAdminUser, orphan);

    expect(await screen.findByText("This family has been deleted.")).toBeInTheDocument();
    expect(screen.getByText("Its members and wishes are no longer shown. The sponsorship is kept for the record.")).toBeInTheDocument();
    expect(screen.getByText("No members shown — this family has been deleted.")).toBeInTheDocument();
    expect(screen.queryByText("No family members added yet.")).not.toBeInTheDocument();
  });

  it("hides the deleted-family notice for an active family with no members", async () => {
    const empty: FamilyClaimDetail = {
      ...mockClaim,
      family: { ...mockClaim.family, person_count: 0, min_age: null, max_age: null },
      people: [],
    };

    renderClaim(mockAdminUser, empty);

    expect(await screen.findByText("No family members added yet.")).toBeInTheDocument();
    expect(screen.queryByText("This family has been deleted.")).not.toBeInTheDocument();
  });

  // Orphaned claims — the actions menu must only offer what still works on a
  // deleted family: Edit details and Mark fulfilled 404 on the family lookup,
  // Cancel never touches the family, so it stays.
  const orphanGiftClaim: FamilyClaimDetail = {
    ...mockClaim,
    family: { ...mockClaim.family, display_id: "0", person_count: 0, min_age: null, max_age: null, deleted: true },
    family_wish: null,
    people: [],
  };

  const orphanPaidCashClaim: FamilyClaimDetail = {
    ...orphanGiftClaim,
    commitment_type: "cash",
    payment_status: "paid",
    paid_at: "2025-11-20T00:00:00Z",
  };

  it("hides Mark fulfilled for an orphaned claim but keeps Cancel (admin)", async () => {
    const user = userEvent.setup();
    renderClaim(mockAdminUser, orphanGiftClaim);

    expect(await screen.findByRole("heading", { name: "Family #5" })).toBeInTheDocument();

    await openActionsMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Mark fulfilled" })).not.toBeInTheDocument();
    expect(await screen.findByRole("menuitem", { name: "Cancel sponsorship" })).toBeInTheDocument();
  });

  // The fulfillment gate mirrors the admin sponsorships list (same shared
  // helpers): what the server rejects outright isn't offered, and what it
  // rejects only because the payment hasn't landed is offered but disabled
  // with the reason.
  const fulfilledGiftClaim: FamilyClaimDetail = {
    ...mockClaim,
    fulfilled_at: "2025-12-10T00:00:00Z",
    family_wish: null,
    people: [],
  };

  it("blocks Mark fulfilled on an unpaid cash sponsorship, with the reason", async () => {
    const user = userEvent.setup();
    renderClaim(mockAdminUser, pendingCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    const fulfill = await screen.findByRole("menuitem", { name: "Mark fulfilled" });
    expect(fulfill).toBeDisabled();
    expect(fulfill).toHaveAttribute("title", "Record the payment before fulfilling a cash sponsorship");
    // Cancelling is still the action an unpaid sponsorship takes
    expect(screen.getByRole("menuitem", { name: "Cancel sponsorship" })).toBeEnabled();
  });

  it("hides Mark fulfilled once the sponsorship is fulfilled", async () => {
    const user = userEvent.setup();
    renderClaim(mockAdminUser, fulfilledGiftClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Mark fulfilled" })).not.toBeInTheDocument();
    expect(await screen.findByRole("menuitem", { name: "Cancel sponsorship" })).toBeInTheDocument();
  });

  it("hides Edit details for an orphaned claim but keeps Cancel (owner)", async () => {
    const user = userEvent.setup();
    renderClaim(mockDonorUser, orphanGiftClaim);

    expect(await screen.findByRole("heading", { name: "Family #5" })).toBeInTheDocument();

    await openActionsMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Edit details" })).not.toBeInTheDocument();
    expect(await screen.findByRole("menuitem", { name: "Cancel sponsorship" })).toBeInTheDocument();
  });

  it("hides the whole actions menu on an orphaned paid claim (owner)", async () => {
    renderClaim(mockDonorUser, orphanPaidCashClaim);

    expect(await screen.findByRole("heading", { name: "Family #5" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
  });

  it("hides the whole actions menu on an orphaned paid claim (admin)", async () => {
    renderClaim(mockAdminUser, orphanPaidCashClaim);

    expect(await screen.findByRole("heading", { name: "Family #5" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
  });

  const pendingCashClaim: FamilyClaimDetail = {
    ...mockClaim,
    commitment_type: "cash",
    payment_status: "pending",
    paid_at: null,
    payment_expires_at: "2025-12-04T00:00:00Z",
    includes_groceries: true,
    family_wish: null,
    people: [],
  };

  const paidCashClaim: FamilyClaimDetail = {
    ...mockClaim,
    commitment_type: "cash",
    payment_status: "paid",
    paid_at: "2025-11-20T00:00:00Z",
    payment_expires_at: null,
    includes_groceries: true,
    family_wish: null,
    people: [],
  };

  it("shows the awaiting-payment state, expiry, cart CTA and reassurance note for pending cash", async () => {
    renderClaim(mockDonorUser, pendingCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByText("Awaiting payment")).toBeInTheDocument();
    expect(screen.getByText("Payment expires")).toBeInTheDocument();
    expect(screen.getByText("If your payment doesn't match automatically, an admin will review it within a day.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to cart & checkout" })).toBeInTheDocument();
  });

  it("hides the cart CTA for non-owners of a pending cash claim", async () => {
    renderClaim(mockAdminUser, pendingCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByText("Awaiting payment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go to cart & checkout" })).not.toBeInTheDocument();
  });

  it("shows the paid date and groceries on a paid cash claim", async () => {
    renderClaim(mockDonorUser, paidCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getByText(/incl\. groceries/)).toBeInTheDocument();
    expect(screen.queryByText("Awaiting payment")).not.toBeInTheDocument();
  });

  it("hides the commitment dropdown in the edit dialog once the claim is paid", async () => {
    const user = userEvent.setup();
    renderClaim(mockDonorUser, paidCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Edit details" }));

    await screen.findByText("Edit Sponsorship Details");
    expect(screen.queryByLabelText("Commitment Type")).not.toBeInTheDocument();
    expect(screen.getByText(/locked once the sponsorship is paid/)).toBeInTheDocument();
  });

  it("closes the edit dialog on Escape", async () => {
    const user = userEvent.setup();
    renderClaim(mockDonorUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Edit details" }));
    await screen.findByText("Edit Sponsorship Details");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText("Edit Sponsorship Details")).not.toBeInTheDocument();
    });
  });

  it("renders the claim details for the owner", async () => {
    renderClaim(mockDonorUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByText("Board game fans")).toBeInTheDocument();
    expect(screen.getByText("Sponsorship Details")).toBeInTheDocument();
    expect(screen.getByText("Please wrap gifts")).toBeInTheDocument();
    // Family wish + member wish
    expect(screen.getByText("Family outing")).toBeInTheDocument();
    // Name cell renders as "<Role label> <given name>"
    expect(screen.getByText("Son Sam")).toBeInTheDocument();
    // Owner does not see a separate Donor row
    expect(screen.queryByText("Donor")).not.toBeInTheDocument();
  });

  it("lets the owner cancel the claim via the confirm dialog", async () => {
    const user = userEvent.setup();
    const cancelSpy = vi.spyOn(api, "donorCancelClaim").mockResolvedValue(undefined);
    renderClaim(mockDonorUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Cancel sponsorship" }));
    await user.click(await screen.findByRole("button", { name: "Yes, cancel" }));

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith(1);
    });
    expect(await screen.findByText("Sponsorship cancelled")).toBeInTheDocument();
  });

  it("hides Cancel sponsorship from the owner of a paid cash claim", async () => {
    const user = userEvent.setup();
    renderClaim(mockDonorUser, paidCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Cancel sponsorship" })).not.toBeInTheDocument();
  });

  it("hides Cancel sponsorship from admins for a paid cash claim", async () => {
    const user = userEvent.setup();
    renderClaim(mockAdminUser, paidCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Mark fulfilled" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Cancel sponsorship" })).not.toBeInTheDocument();
  });

  it("offers Mark fulfilled to admins instead of Edit details", async () => {
    const user = userEvent.setup();
    const fulfillSpy = vi.spyOn(api, "donorFulfillClaim").mockResolvedValue(mockClaim);
    renderClaim(mockAdminUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    // Admin is not the owner — the donor name is shown
    expect(screen.getByText("Donor")).toBeInTheDocument();

    await openActionsMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Edit details" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Mark fulfilled" }));
    await user.click(await screen.findByRole("button", { name: "Yes, fulfill" }));

    await waitFor(() => {
      expect(fulfillSpy).toHaveBeenCalledWith(1);
    });
  });

  // An admin's own sponsorship gets the admin actions on top of the owner's.
  const adminOwnClaim: FamilyClaimDetail = {
    ...mockClaim,
    donor_user_id: mockAdminUser.id,
    donor_display_name: mockAdminUser.display_name,
  };

  it("offers Mark fulfilled on an admin's own sponsorship, alongside the owner actions", async () => {
    const user = userEvent.setup();
    const fulfillSpy = vi.spyOn(api, "donorFulfillClaim").mockResolvedValue(mockClaim);
    renderClaim(mockAdminUser, adminOwnClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    // The donor is named even when it's them
    expect(screen.getByText("Donor")).toBeInTheDocument();

    await openActionsMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Edit details" })).toBeInTheDocument();
    const fulfill = await screen.findByRole("menuitem", { name: "Mark fulfilled" });
    expect(fulfill).toBeEnabled();
    // One Cancel entry, not two
    expect(screen.getAllByRole("menuitem", { name: "Cancel sponsorship" })).toHaveLength(1);

    await user.click(fulfill);
    await user.click(await screen.findByRole("button", { name: "Yes, fulfill" }));

    await waitFor(() => {
      expect(fulfillSpy).toHaveBeenCalledWith(1);
    });
  });

  it("links admins back to the admin sponsorships list", async () => {
    renderClaim(mockAdminUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByRole("link", { name: "← Sponsorships" })).toHaveAttribute("href", "/admin/sponsorships");
  });

  it("links donors back to their own sponsorships", async () => {
    renderClaim(mockDonorUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    expect(screen.getByRole("link", { name: "← My Sponsorships" })).toHaveAttribute("href", "/donor/claims");
  });

  it("warns that fulfilling a gift sponsorship also receives the wishes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "donorFulfillClaim").mockResolvedValue(mockClaim);
    renderClaim(mockAdminUser);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Mark fulfilled" }));

    expect(await screen.findByText(/The family's wishes will also be marked as received today\./)).toBeInTheDocument();
  });

  it("keeps the wishes note out of the cash fulfill confirmation", async () => {
    const user = userEvent.setup();
    renderClaim(mockAdminUser, paidCashClaim);

    await waitFor(() => {
      expect(screen.getByText("2-1")).toBeInTheDocument();
    });

    await openActionsMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Mark fulfilled" }));

    expect(await screen.findByText(/This indicates the cash has been received/)).toBeInTheDocument();
    expect(screen.queryByText(/wishes will also be marked as received/)).not.toBeInTheDocument();
  });

  describe("wish table column order", () => {
    const headerOrder = () => screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());

    const dragBefore = (source: HTMLElement, target: HTMLElement) => {
      target.getBoundingClientRect = () =>
        ({ left: 0, width: 200, top: 0, bottom: 0, right: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      // jsdom drag events carry no clientX; the component treats that as
      // the left edge, so the unit drops before the target.
      fireEvent.dragStart(source, { dataTransfer: { setData: () => {} } });
      fireEvent.dragOver(target, { dataTransfer: { setData: () => {} } });
      fireEvent.drop(target, { dataTransfer: { setData: () => {} } });
    };

    it("drag reorders the wish table columns and persists the order", async () => {
      renderClaim(mockDonorUser);
      await waitFor(() => expect(screen.getByText("Family Members & Wishes")).toBeInTheDocument());

      expect(headerOrder()).toEqual(["Name", "Age", "Practical Wish", "Fun Wish"]);

      const age = screen.getByRole("columnheader", { name: "Age" });
      const name = screen.getByRole("columnheader", { name: "Name" });
      dragBefore(age, name);

      expect(headerOrder()).toEqual(["Age", "Name", "Practical Wish", "Fun Wish"]);
      expect(JSON.parse(localStorage.getItem("kim:columnOrder:donorClaimWishes")!)).toEqual(["age", "name", "practical_wish", "fun_wish"]);

      // Reset-order button appears and restores the default layout
      const resetBtn = await screen.findByRole("button", { name: "Reset order" });
      const user = userEvent.setup();
      await user.click(resetBtn);
      expect(headerOrder()).toEqual(["Name", "Age", "Practical Wish", "Fun Wish"]);
    });

    it("the paired wish columns move together as one unit", async () => {
      renderClaim(mockDonorUser);
      await waitFor(() => expect(screen.getByText("Family Members & Wishes")).toBeInTheDocument());

      const funWish = screen.getByRole("columnheader", { name: "Fun Wish" });
      const age = screen.getByRole("columnheader", { name: "Age" });
      dragBefore(funWish, age);

      // The whole pair lands before Age, still adjacent
      expect(headerOrder()).toEqual(["Name", "Practical Wish", "Fun Wish", "Age"]);
      expect(JSON.parse(localStorage.getItem("kim:columnOrder:donorClaimWishes")!)).toEqual(["name", "practical_wish", "fun_wish", "age"]);
    });

    it("restores a persisted wish table order", async () => {
      localStorage.setItem("kim:columnOrder:donorClaimWishes", JSON.stringify(["age", "name", "practical_wish", "fun_wish"]));
      renderClaim(mockDonorUser);
      await waitFor(() => expect(screen.getByText("Family Members & Wishes")).toBeInTheDocument());

      expect(headerOrder()).toEqual(["Age", "Name", "Practical Wish", "Fun Wish"]);
    });

    it("shows Reset order on an empty claim when the persisted order is customized", async () => {
      localStorage.setItem("kim:columnOrder:donorClaimWishes", JSON.stringify(["age", "name", "practical_wish", "fun_wish"]));
      renderClaim(mockDonorUser, { ...mockClaim, people: [] });

      await screen.findByText("No family members added yet.");
      expect(screen.getByRole("button", { name: "Reset order" })).toBeInTheDocument();
    });
  });
});
