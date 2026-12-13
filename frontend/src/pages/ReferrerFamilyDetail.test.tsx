import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth, referrerFamilyDetail, referrerFamilyPeople } from "../lib/queryKeys";
import { headerUser } from "../test/fixtures";
import type { FamilyDetail } from "../types";
import ReferrerFamilyDetail from "./ReferrerFamilyDetail";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockFamily: FamilyDetail = {
  id: 1,
  referrer_id: 2,
  referrer_name: "Jane Smith",
  delivery_user_id: null,
  delivery_user_name: null,
  display_id: "2-1",
  family_name: "The Smiths",
  bio: "A lovely family",
  address: "123 Main St",
  phone_number: "555-123-4567",
  family_wish: "A warm blanket",
  contact_name: "Mom Smith",
  deleted_at: null,
  person_count: 3,
  verification_status: "verified",
  wish_approval_status: "entering_wishes",
  wish_review_requested_at: null,
  wish_rejection_reason: null,
  referrer_notes: "Called twice, prefers email",
  contact_email: null,
  claim_status: null,
  claim_commitment_type: null,
  claim_donor_name: null,
  claim_id: null,
};

const mockFamilyNoNotes: FamilyDetail = {
  ...mockFamily,
  referrer_notes: null,
};

const mockFamilyAdminLocked: FamilyDetail = {
  ...mockFamily,
  wish_approval_status: "fully_approved",
};

const mockFamilyRejectedByAdmin: FamilyDetail = {
  ...mockFamily,
  wish_approval_status: "waiting_admin",
  wish_rejection_reason: "Please add more details",
};

const mockFamilyAwaitingAdmin: FamilyDetail = {
  ...mockFamily,
  wish_approval_status: "waiting_admin",
};

function createQueryClient() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(auth, headerUser);
  return qc;
}

function wrap(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ToastContainer>
        <MemoryRouter initialEntries={["/referrer/families/1"]}>
          <AuthProvider>
            <Routes>
              <Route path="/referrer/families/:id" element={children} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </ToastContainer>
    </QueryClientProvider>
  );
}

function renderPage(family: FamilyDetail) {
  const qc = createQueryClient();

  // Pre-set query data so the component renders immediately
  qc.setQueryData(referrerFamilyDetail(String(family.id)), family);
  qc.setQueryData(referrerFamilyPeople(String(family.id)), { people: [], total: 0, page: 1, page_size: 20, total_pages: 1 });

  vi.spyOn(api, "getReferrerFamily").mockResolvedValue(family);
  vi.spyOn(api, "listReferrerFamilyPeople").mockResolvedValue({ people: [], total: 0, page: 1, page_size: 20, total_pages: 1 });
  vi.spyOn(api, "updateReferrerFamily").mockResolvedValue(family);
  vi.spyOn(api, "referrerApproveWishes").mockResolvedValue(family);

  render(<ReferrerFamilyDetail />, { wrapper: wrap(qc) });

  return qc;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ReferrerFamilyDetail — Internal Notes", () => {
  beforeEach(() => {
    vi.spyOn(api, "getReferrerFamily").mockClear();
    vi.spyOn(api, "listReferrerFamilyPeople").mockClear();
    vi.spyOn(api, "updateReferrerFamily").mockClear();
    vi.spyOn(api, "referrerApproveWishes").mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows Internal Notes section in family detail", async () => {
    renderPage(mockFamily);

    await waitFor(() => {
      expect(screen.getByText("📝 Internal Notes")).toBeInTheDocument();
    });
  });

  it("shows 'Set' badge when notes exist", async () => {
    renderPage(mockFamily);

    await waitFor(() => {
      expect(screen.getByText("Set")).toBeInTheDocument();
    });
  });

  it("does not show 'Set' badge when notes are null", async () => {
    renderPage(mockFamilyNoNotes);

    await waitFor(() => {
      expect(screen.getByText("📝 Internal Notes")).toBeInTheDocument();
    });
    expect(screen.queryByText("Set")).not.toBeInTheDocument();
  });

  it("shows privacy hint when collapsed", async () => {
    renderPage(mockFamily);

    await waitFor(() => {
      expect(screen.getByText("Visible only to you and admins")).toBeInTheDocument();
    });
  });

  it("expands notes section on click", async () => {
    const user = userEvent.setup();
    renderPage(mockFamily);

    const toggle = screen.getByText("📝 Internal Notes").closest("button");
    expect(toggle).toBeTruthy();
    await user.click(toggle!);

    // After expanding, textarea should be visible
    await waitFor(() => {
      const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      const notesTextarea = textareas.find((t) => t.value === mockFamily.referrer_notes);
      expect(notesTextarea).toBeTruthy();
    });
  });

  it("shows character counter in expanded state", async () => {
    const user = userEvent.setup();
    renderPage(mockFamily);

    const toggle = screen.getByText("📝 Internal Notes").closest("button");
    await user.click(toggle!);

    await waitFor(() => {
      expect(screen.getByText(new RegExp(`${mockFamily.referrer_notes!.length}/1000`))).toBeInTheDocument();
    });
  });

  it("calls updateReferrerFamily with referrer_notes on save", async () => {
    const user = userEvent.setup();
    renderPage(mockFamilyNoNotes);

    // Expand notes section
    const toggle = screen.getByText("📝 Internal Notes").closest("button");
    await user.click(toggle!);

    // Wait for textarea to appear and type in it
    await waitFor(() => {
      const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      const notesTextarea = textareas.find((t) => t.placeholder === "Add internal notes…");
      expect(notesTextarea).toBeTruthy();
    });

    const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    const notesTextarea = textareas.find((t) => t.placeholder === "Add internal notes…")!;
    await user.type(notesTextarea, "Test note");

    await user.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(api.updateReferrerFamily).toHaveBeenCalledWith(1, { referrer_notes: "Test note" });
    });
  });

  it("notes section is present even when family is admin-locked", async () => {
    renderPage(mockFamilyAdminLocked);

    await waitFor(() => {
      expect(screen.getByText("📝 Internal Notes")).toBeInTheDocument();
    });
    // The "Visible only to you and admins" hint should be visible
    expect(screen.getByText("Visible only to you and admins")).toBeInTheDocument();
  });
});

describe("ReferrerFamilyDetail — Submit for admin review", () => {
  beforeEach(() => {
    vi.spyOn(api, "getReferrerFamily").mockClear();
    vi.spyOn(api, "listReferrerFamilyPeople").mockClear();
    vi.spyOn(api, "updateReferrerFamily").mockClear();
    vi.spyOn(api, "referrerApproveWishes").mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows 'Submit for admin review' at family lock", async () => {
    renderPage(mockFamily);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Submit for admin review" })).toBeInTheDocument();
    });
  });

  it("shows 'Re-submit for admin review' after admin rejection", async () => {
    renderPage(mockFamilyRejectedByAdmin);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Re-submit for admin review" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Submit for admin review" })).not.toBeInTheDocument();
  });

  it("shows no submit button while awaiting admin review", async () => {
    renderPage(mockFamilyAwaitingAdmin);

    await waitFor(() => {
      expect(screen.getByText("Awaiting admin review:")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /submit for admin review/i })).not.toBeInTheDocument();
  });

  it("shows no submit button when admin-locked", async () => {
    renderPage(mockFamilyAdminLocked);

    await waitFor(() => {
      expect(screen.getByText("Admin-approved:")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /submit for admin review/i })).not.toBeInTheDocument();
  });

  it("warns that only an admin can unlock, then calls referrerApproveWishes on confirm", async () => {
    const user = userEvent.setup();
    renderPage(mockFamily);

    await user.click(await screen.findByRole("button", { name: "Submit for admin review" }));

    // Warning must be visible in the confirm dialog
    await expect(screen.getByText(/only an admin can unlock/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, submit" }));

    // React Query passes a mutation context as the second arg — only the id matters here
    await waitFor(() => {
      expect(api.referrerApproveWishes).toHaveBeenCalledWith(1, expect.anything());
    });
  });

  it("does not call referrerApproveWishes when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    renderPage(mockFamily);

    await user.click(await screen.findByRole("button", { name: "Submit for admin review" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(api.referrerApproveWishes).not.toHaveBeenCalled();
  });
});

describe("ReferrerFamilyDetail — admin-locked controls", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("hides the Add person button for an admin-approved family", async () => {
    renderPage(mockFamilyAdminLocked);

    await waitFor(() => {
      expect(screen.getByText("Admin-approved:")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "+ Add person" })).not.toBeInTheDocument();
  });

  it("keeps the Add person button for an editable family", async () => {
    renderPage(mockFamily);

    expect(await screen.findByRole("button", { name: "+ Add person" })).toBeInTheDocument();
  });
});
