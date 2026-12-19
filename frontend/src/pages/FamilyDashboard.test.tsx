import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth } from "../lib/queryKeys";
import { headerUser } from "../test/fixtures";
import type { Deadline, FamilySelfServiceDetail } from "../types";
import FamilyDashboard from "./FamilyDashboard";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const familyBase: FamilySelfServiceDetail = {
  id: 5,
  referrer_id: 2,
  referrer_name: "Referrer Ray",
  // Self-service view: the bare position, no referrer prefix
  display_id: "1",
  family_name: "The Johnsons",
  bio: "We love board games.",
  address: "123 Main St",
  phone_number: "555-0100",
  family_wish: "A family evening together",
  contact_name: "Alice Johnson",
  deleted_at: null,
  person_count: 3,
  verification_status: "verified",
  wish_approval_status: "entering_wishes",
  wish_review_requested_at: null,
  wish_rejection_reason: null,
};

function renderDashboard(family: FamilySelfServiceDetail, deadlines: Deadline[] = []) {
  vi.spyOn(api, "getFamilyMe").mockResolvedValue(family);
  vi.spyOn(api, "listDeadlines").mockResolvedValue({ deadlines });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/family/dashboard"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <FamilyDashboard />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("FamilyDashboard", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the family profile and the people management link", async () => {
    renderDashboard(familyBase);

    await waitFor(() => {
      expect(screen.getByText("Family Dashboard")).toBeInTheDocument();
    });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.getByText("Alice Johnson")).toBeInTheDocument();
    expect(screen.getByText("Manage People")).toBeInTheDocument();
    expect(screen.getByText("A family evening together")).toBeInTheDocument();
  });

  it("requests referrer review via the confirm dialog", async () => {
    const user = userEvent.setup();
    const requestSpy = vi
      .spyOn(api, "requestFamilyReview")
      .mockResolvedValue({ ...familyBase, wish_approval_status: "waiting_referrer", wish_review_requested_at: "2025-12-01T00:00:00Z" });

    renderDashboard(familyBase);

    await user.click(await screen.findByRole("button", { name: "DONE" }));
    await user.click(await screen.findByRole("button", { name: "Yes, I am done" }));

    await waitFor(() => {
      expect(requestSpy).toHaveBeenCalled();
    });
    expect(await screen.findByText("Review requested")).toBeInTheDocument();
  });

  it("locks editing and the people link when the family is fully approved", async () => {
    renderDashboard({
      ...familyBase,
      wish_approval_status: "fully_approved",
    });

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });

    // No edit button, and the manage-people card is disabled
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.getByText("Locked — contact your referrer to request changes")).toBeInTheDocument();
  });

  it("shows the family_info deadline banner when one is configured", async () => {
    renderDashboard(familyBase, [
      {
        id: 1,
        type: "family_info",
        label: "Family information",
        due_date: "2099-12-15",
        mode: "enforced",
        created_at: "2025-01-01T00:00:00Z",
      },
    ]);

    // The banner text is split across spans (label, "due", date)
    await screen.findByText("Family information");
    expect(screen.getByText("Dec 15, 2099")).toBeInTheDocument();
    // The row is in the future → upcoming wording ("due", not "deadline was")
    expect(screen.getByText("due", { exact: true })).toBeInTheDocument();
  });
});
