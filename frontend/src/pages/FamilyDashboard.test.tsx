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
  handed_off_at: "2026-01-15T12:00:00Z",
};

function renderDashboard(
  family: FamilySelfServiceDetail,
  deadlines: Deadline[] = [],
  photos: FamilyThankYouPhoto[] = [],
  photosError?: Error,
  handedOff: boolean = true,
  noteError?: Error
) {
  family = { ...family, handed_off_at: handedOff ? "2026-01-15T12:00:00Z" : null };
  vi.spyOn(api, "getFamilyMe").mockResolvedValue(family);
  vi.spyOn(api, "listDeadlines").mockResolvedValue({ deadlines });
  if (photosError) {
    vi.spyOn(api, "familyListThankYouPhotos").mockRejectedValue(photosError);
  } else {
    vi.spyOn(api, "familyListThankYouPhotos").mockResolvedValue({ photos });
  }
  if (noteError) {
    vi.spyOn(api, "getFamilyThankYouNote").mockRejectedValue(noteError);
  } else {
    vi.spyOn(api, "getFamilyThankYouNote").mockResolvedValue({ note: null });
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
    label: "Thank-you photo",
    donor_consent: true,
    public_consent: false,
    content_type: "image/jpeg",
    size_bytes: 2048,
    created_at: "2026-12-01T12:00:00Z",
  };

  it("hides the thank-you card until the family is handed off", async () => {
    const listSpy = vi.spyOn(api, "familyListThankYouPhotos");
    const noteSpy = vi.spyOn(api, "getFamilyThankYouNote");
    renderDashboard(familyBase, [], [], undefined, false);
    await screen.findByText("My Family Profile");
    expect(screen.queryByText("Thank-you photos")).not.toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
    expect(noteSpy).not.toHaveBeenCalled();
  });

  it("lists the family's uploads", async () => {
    renderDashboard(familyBase, [], [photo]);
    expect(await screen.findByText("1 of 6 thank-you photos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("saves the family's thank-you note", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(api, "patchFamilyThankYouNote").mockResolvedValue({ note: "Thank you!" });
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    await user.type(screen.getByLabelText(/Thank-you note/), "Thank you!");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("Thank you!"));
  });

  it("shows a note load error and disables saving so a failed load cannot clear the note", async () => {
    const save = vi.spyOn(api, "patchFamilyThankYouNote").mockResolvedValue({ note: null });
    renderDashboard(familyBase, [], [], undefined, true, new Error("boom"));
    expect(await screen.findByText("Could not load your thank-you note.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save note" })).toBeDisabled();
    expect(save).not.toHaveBeenCalled();
  });

  it("changes a photo's public-use consent after upload", async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, "patchFamilyThankYouPhoto").mockResolvedValue({ ...photo, public_consent: true });
    renderDashboard(familyBase, [], [photo]);
    await screen.findByText("1 of 6 thank-you photos");
    await user.click(screen.getByLabelText(/Public use allowed/));
    await waitFor(() => expect(patch).toHaveBeenCalledWith(7, true));
  });

  it("keeps unsaved note edits when the note refetches after saving", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "patchFamilyThankYouNote").mockResolvedValue({ note: "Thank you!" });
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    const note = screen.getByLabelText(/Thank-you note/);
    await user.type(note, "Thank you!");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    // The save invalidates the note query; the refetched (stale mock) value
    // must not reset the draft the family just typed.
    await waitFor(() => expect(note).toHaveValue("Thank you!"));
  });

  it("disables Save note until the draft differs from the saved note", async () => {
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    const save = screen.getByRole("button", { name: "Save note" });
    expect(save).toBeDisabled();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Thank-you note/), "Hi");
    expect(save).toBeEnabled();
    await user.clear(screen.getByLabelText(/Thank-you note/));
    expect(save).toBeDisabled();
  });

  it("reconciles the draft to the server-sanitized note on save", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "patchFamilyThankYouNote").mockResolvedValue({ note: "Hello" });
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    const note = screen.getByLabelText(/Thank-you note/);
    await user.type(note, "Hello ");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(note).toHaveValue("Hello"));
    expect(screen.getByRole("button", { name: "Save note" })).toBeDisabled();
  });

  it("flips the public-use checkbox immediately, before the patch resolves", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "patchFamilyThankYouPhoto").mockImplementation(() => new Promise<FamilyThankYouPhoto>(() => undefined));
    renderDashboard(familyBase, [], [photo]);
    await screen.findByText("1 of 6 thank-you photos");
    const checkbox = screen.getByLabelText(/Public use allowed/);
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await waitFor(() => expect(checkbox).toBeChecked());
  });

  it("rolls the public-use checkbox back when the patch fails", async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, "patchFamilyThankYouPhoto").mockRejectedValue(new Error("boom"));
    renderDashboard(familyBase, [], [photo]);
    await screen.findByText("1 of 6 thank-you photos");
    const checkbox = screen.getByLabelText(/Public use allowed/);
    await user.click(checkbox);
    await waitFor(() => expect(patch).toHaveBeenCalledWith(7, true));
    await waitFor(() => expect(checkbox).not.toBeChecked());
  });

  it("caps the thank-you note at the backend's 1500-char limit", async () => {
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    const note = screen.getByLabelText(/Thank-you note/);
    expect(note).toHaveAttribute("maxLength", "1500");
    expect(note.tagName).toBe("TEXTAREA");
  });

  it("refuses to open the picker until donor consent is checked", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "familyCreateThankYouPhoto");
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    await user.click(screen.getByRole("button", { name: "Add photo(s)" }));
    expect(await screen.findByText(/confirm you have permission/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("uploads the picked photos with consent, no note on the upload", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "familyCreateThankYouPhoto").mockResolvedValue(photo);
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    await user.click(screen.getByLabelText(/parent\/guardian/));
    await user.click(screen.getByLabelText(/Also allow public use/));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File([new Uint8Array([1, 2, 3])], "card.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ donor_consent: true, public_consent: true });
    expect(create.mock.calls[0]?.[0]).not.toHaveProperty("note");
    expect(create.mock.calls[0]?.[0].data_base64).toBeTruthy();
  });

  it("keeps the photos that landed when one upload fails", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "familyCreateThankYouPhoto").mockResolvedValueOnce(photo).mockRejectedValueOnce(new Error("boom"));
    renderDashboard(familyBase);
    await screen.findByText("No photos yet.");
    await user.click(screen.getByLabelText(/parent\/guardian/));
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
    expect(screen.getByRole("button", { name: "Add photo(s)" })).toBeDisabled();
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
    await screen.findByText("1 of 6 thank-you photos");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(await screen.findByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(7));
  });
});
