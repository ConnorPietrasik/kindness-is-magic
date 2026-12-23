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
import type { Deadline, FamilySelfServiceDetail, FamilyThankYouPhoto } from "../types";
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

function renderDashboard(
  family: FamilySelfServiceDetail,
  deadlines: Deadline[] = [],
  photos: FamilyThankYouPhoto[] = [],
  photosError?: Error
) {
  vi.spyOn(api, "getFamilyMe").mockResolvedValue(family);
  vi.spyOn(api, "listDeadlines").mockResolvedValue({ deadlines });
  if (photosError) {
    vi.spyOn(api, "familyListThankYouPhotos").mockRejectedValue(photosError);
  } else {
    vi.spyOn(api, "familyListThankYouPhotos").mockResolvedValue({ photos });
  }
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

describe("FamilyDashboard thank-you photos", () => {
  afterEach(() => {
    cleanup();
  });

  const photo: FamilyThankYouPhoto = {
    id: 7,
    url_token: "tok_fam1",
    label: "The kids loved the coats!",
    note: "The kids loved the coats!",
    content_type: "image/jpeg",
    size_bytes: 2048,
    created_at: "2026-12-01T12:00:00Z",
  };

  it("lists the family's uploads with their notes", async () => {
    renderDashboard(familyBase, [], [photo]);
    expect(await screen.findByText("The kids loved the coats!")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("caps the sponsor note at the backend's 500-char limit", async () => {
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    expect(screen.getByLabelText(/Note for your sponsor/)).toHaveAttribute("maxLength", "500");
  });

  it("uploads the picked photos with the note", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "familyCreateThankYouPhoto").mockResolvedValue(photo);
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    await user.type(screen.getByLabelText(/Note for your sponsor/), "Thank you!");
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File([new Uint8Array([1, 2, 3])], "card.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ note: "Thank you!" });
    expect(create.mock.calls[0]?.[0].data_base64).toBeTruthy();
  });

  it("keeps the photos that landed when one upload fails", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "familyCreateThankYouPhoto").mockResolvedValueOnce(photo).mockRejectedValueOnce(new Error("boom"));
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, [
      new File([new Uint8Array([1, 2, 3])], "card-a.jpg", { type: "image/jpeg" }),
      new File([new Uint8Array([4, 5, 6])], "card-b.jpg", { type: "image/jpeg" }),
    ]);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Thank-you photo added")).toBeInTheDocument();
    expect(await screen.findByText("1 photo could not be added")).toBeInTheDocument();
  });

  it("shows the count and disables adding at the cap", async () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...photo, id: i + 1 }));
    renderDashboard(familyBase, [], six);
    expect(await screen.findByText("6 of 6 thank-you photos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled();
  });

  it("shows a load error instead of an empty list when photos fail to load", async () => {
    renderDashboard(familyBase, [], [], new Error("boom"));
    expect(await screen.findByText("Could not load your thank-you photos.")).toBeInTheDocument();
    expect(screen.queryByText("No photos yet.")).not.toBeInTheDocument();
  });

  it("removes a photo after confirmation", async () => {
    const user = userEvent.setup();
    const remove = vi.spyOn(api, "familyDeleteThankYouPhoto").mockResolvedValue(undefined);
    renderDashboard(familyBase, [], [photo]);
    await screen.findByText("The kids loved the coats!");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(await screen.findByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(7));
  });
});
