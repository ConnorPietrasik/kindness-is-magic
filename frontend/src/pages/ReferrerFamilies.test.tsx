import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth, pendingFamilies as PENDING_FAMILIES_KEY, referrerFamilies, referrerMe } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { headerUser } from "../test/fixtures";
import type { FamilyDetail, ReferrerDetail } from "../types";
import ReferrerFamilies from "./ReferrerFamilies";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const mockReferrer: ReferrerDetail = {
  id: 2,
  name: "Jane Smith",
  family_limit: 5,
  phone_number: "555-0000",
  pickup_window: null,
  family_invite_code: "KFI-1234567890",
  family_count: 4,
  approval_status: "approved",
  approved_by_admin_name: "Admin",
  approved_at: "2025-01-01T00:00:00Z",
  created_at: "2025-01-01T00:00:00Z",
  deleted_at: null,
  invite_count: 0,
  email: null,
};

function makeFamily(overrides: Partial<FamilyDetail> & Pick<FamilyDetail, "id" | "family_name">): FamilyDetail {
  return {
    referrer_id: 2,
    referrer_name: "Jane Smith",
    delivery_user_id: null,
    delivery_user_name: null,
    display_id: String(overrides.id),
    bio: "A lovely family",
    address: "123 Main St",
    phone_number: "555-1234-5678",
    family_wish: "A warm blanket",
    contact_name: "Contact",
    deleted_at: null,
    person_count: 3,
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

const familyEditable = makeFamily({ id: 1, family_name: "The Smiths" });
const familyRejectedByAdmin = makeFamily({
  id: 2,
  family_name: "The Joneses",
  wish_approval_status: "waiting_admin",
  wish_rejection_reason: "Please add more details",
});
const familyAwaitingAdmin = makeFamily({ id: 3, family_name: "The Browns", wish_approval_status: "waiting_admin" });
const familyAdminLocked = makeFamily({ id: 4, family_name: "The Greens", wish_approval_status: "fully_approved" });

const allFamilies = [familyEditable, familyRejectedByAdmin, familyAwaitingAdmin, familyAdminLocked];

function listResponse(families: FamilyDetail[]) {
  return { families, total: families.length, page: 1, page_size: 20, total_pages: 1 };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function createQueryClient(families: FamilyDetail[] = allFamilies, referrer: ReferrerDetail = mockReferrer) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(auth, headerUser);
  qc.setQueryData(referrerMe, referrer);
  qc.setQueryData(PENDING_FAMILIES_KEY, []);
  qc.setQueryData(referrerFamilies, listResponse(families));
  return qc;
}

function wrap(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ToastContainer>
        <MemoryRouter initialEntries={["/referrer/families"]}>
          <AuthProvider>{children}</AuthProvider>
        </MemoryRouter>
      </ToastContainer>
    </QueryClientProvider>
  );
}

function renderPage(families: FamilyDetail[] = allFamilies, referrer: ReferrerDetail = mockReferrer) {
  const qc = createQueryClient(families, referrer);

  vi.spyOn(api, "getReferrerMe").mockResolvedValue(referrer);
  vi.spyOn(api, "listPendingFamilies").mockResolvedValue([]);
  vi.spyOn(api, "listReferrerFamilies").mockResolvedValue(listResponse(families));
  const first = families[0]!;
  vi.spyOn(api, "getReferrerFamily").mockResolvedValue(first);
  vi.spyOn(api, "createReferrerFamily").mockResolvedValue(first);
  vi.spyOn(api, "updateReferrerFamily").mockResolvedValue(first);
  vi.spyOn(api, "deleteReferrerFamily").mockResolvedValue(undefined);
  vi.spyOn(api, "referrerApproveWishes").mockResolvedValue(first);

  render(<ReferrerFamilies />, { wrapper: wrap(qc) });

  return qc;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ReferrerFamilies — Invite family link", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("links to the family invites page", async () => {
    renderPage();

    const link = await screen.findByRole("link", { name: "Invite family" });
    expect(link).toHaveAttribute("href", ROUTES.REFERRER_FAMILY_INVITES);
  });

  it("hides the link when the referrer is at the family limit", async () => {
    renderPage(allFamilies, { ...mockReferrer, family_count: 5, family_limit: 5 });

    await screen.findByRole("heading", { name: "Verified Families" });
    expect(screen.queryByRole("link", { name: "Invite family" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Add family" })).not.toBeInTheDocument();
  });
});

describe("ReferrerFamilies — Submit for admin review", () => {
  beforeEach(() => {
    vi.spyOn(api, "getReferrerMe").mockClear();
    vi.spyOn(api, "listPendingFamilies").mockClear();
    vi.spyOn(api, "listReferrerFamilies").mockClear();
    vi.spyOn(api, "getReferrerFamily").mockClear();
    vi.spyOn(api, "createReferrerFamily").mockClear();
    vi.spyOn(api, "updateReferrerFamily").mockClear();
    vi.spyOn(api, "deleteReferrerFamily").mockClear();
    vi.spyOn(api, "referrerApproveWishes").mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows 'Submit' for family-locked rows and 'Re-submit' for admin-rejected rows only", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Re-submit" })).toBeInTheDocument();

    // Exactly one of each (rows 3 and 4 show neither)
    expect(screen.getAllByRole("button", { name: "Submit" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Re-submit" })).toHaveLength(1);

    // The awaiting-admin row keeps only Manage/Submit-less Edit/Delete; the
    // admin-locked row is covered by the lock tests below
    const brownRow = screen.getByRole("row", { name: /The Browns/ });
    expect(within(brownRow).queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
    const greenRow = screen.getByRole("row", { name: /The Greens/ });
    expect(within(greenRow).queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
  });

  it("shows no submit buttons when all families are locked", async () => {
    renderPage([familyAwaitingAdmin, familyAdminLocked]);

    await waitFor(() => {
      expect(screen.getByRole("row", { name: /The Browns/ })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /submit/i })).not.toBeInTheDocument();
  });

  it("warns that only an admin can unlock, then calls referrerApproveWishes with the row's DB id", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Submit" }));

    // Confirm dialog names the family and carries the lock warning
    expect(screen.getByText("Submit wishes for admin review?")).toBeInTheDocument();
    expect(screen.getByText(/This will lock the wishes for The Smiths/)).toBeInTheDocument();
    expect(screen.getByText(/only an admin can unlock/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, submit" }));

    // React Query passes a mutation context as the second arg — only the id matters here
    await waitFor(() => {
      expect(api.referrerApproveWishes).toHaveBeenCalledWith(1, expect.anything());
    });
  });

  it("resubmit path calls referrerApproveWishes for the rejected family", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Re-submit" }));

    expect(screen.getByText(/This will re-submit the wishes for The Joneses/)).toBeInTheDocument();
    expect(screen.getByText(/only an admin can unlock/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, submit" }));

    await waitFor(() => {
      expect(api.referrerApproveWishes).toHaveBeenCalledWith(2, expect.anything());
    });
  });

  it("does not call referrerApproveWishes when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Submit" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(api.referrerApproveWishes).not.toHaveBeenCalled();
  });
});

describe("ReferrerFamilies — admin-approved families are locked", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("offers no edit/delete controls on an admin-approved row", async () => {
    renderPage();

    const greenRow = await screen.findByRole("row", { name: /The Greens/ });
    await waitFor(() => {
      expect(within(greenRow).getByText("Locked", { exact: true })).toBeInTheDocument();
    });
    expect(within(greenRow).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(greenRow).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();

    // Manage stays available — the family is still readable
    expect(within(greenRow).getByRole("link", { name: "Manage" })).toBeInTheDocument();
  });

  it("keeps edit/delete on rows the admin has not approved", async () => {
    renderPage([familyEditable, familyAwaitingAdmin]);

    for (const name of [/The Smiths/, /The Browns/]) {
      const row = await screen.findByRole("row", { name });
      expect(within(row).getByRole("button", { name: "Edit" })).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: "Delete" })).toBeInTheDocument();
      expect(within(row).queryByText("Locked", { exact: true })).not.toBeInTheDocument();
    }
  });

  it("deletes an unlocked family through the confirm dialog", async () => {
    const user = userEvent.setup();
    renderPage([familyEditable]);

    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByText(/Delete family/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, delete" }));

    await waitFor(() => {
      expect(api.deleteReferrerFamily).toHaveBeenCalledWith(1, expect.anything());
    });
  });
});
