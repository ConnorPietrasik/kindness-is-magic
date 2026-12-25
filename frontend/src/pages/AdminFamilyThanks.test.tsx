import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth } from "../lib/queryKeys";
import { headerUser } from "../test/fixtures";
import type { FamilyThanksItem, FamilyThanksListResponse } from "../types";
import AdminFamilyThanks from "./AdminFamilyThanks";

const makeQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (queryClient: QueryClient = makeQueryClient()) => {
  vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/family-thanks"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <AdminFamilyThanks />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function makeFamily(overrides: Partial<FamilyThanksItem> = {}): FamilyThanksItem {
  return {
    id: 10,
    display_id: "3-2",
    family_name: "The Example Family",
    photos: [],
    note: "The kids loved the coats!",
    latest_material_at: "2026-12-01T12:00:00Z",
    sponsor: { email: "sponsor@example.com", display_name: "Sponsor Person" },
    forwarded_at: null,
    pending: true,
    ...overrides,
  };
}

const listWith = (...families: FamilyThanksItem[]): FamilyThanksListResponse => ({
  families,
  total: families.length,
  page: 1,
  page_size: 50,
  total_pages: families.length > 0 ? 1 : 0,
});

const emptyList: FamilyThanksListResponse = { families: [], total: 0, page: 1, page_size: 50, total_pages: 0 };

describe("AdminFamilyThanks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("lists a family with its sponsor and what it shared", async () => {
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(row).toHaveTextContent("Family #3-2");
    expect(row).toHaveTextContent("sponsor@example.com");
    expect(row).toHaveTextContent("a note");
    expect(row).toHaveTextContent("Owes a forward");
  });

  it("counts photos in the shared summary", async () => {
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(
      listWith(
        makeFamily({
          note: null,
          photos: [
            { id: 1, url_token: "tok_a", created_at: "2026-12-01T12:00:00Z" },
            { id: 2, url_token: "tok_b", created_at: "2026-12-02T12:00:00Z" },
          ],
        })
      )
    );
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(row).toHaveTextContent("2 photos");
  });

  it("flags a family with no sponsor on file", async () => {
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily({ sponsor: null })));
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(row).toHaveTextContent("No sponsor on file");
  });

  it("shows the empty state", async () => {
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(emptyList);
    wrap();
    expect(await screen.findByText("No family thank-yous to forward yet.")).toBeInTheDocument();
  });

  it("forward opens the composer pre-filled from the family's material", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(
      listWith(
        makeFamily({
          photos: [{ id: 1, url_token: "tok_a", created_at: "2026-12-01T12:00:00Z" }],
        })
      )
    );
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Forward" }));

    const dialog = await screen.findByRole("dialog", { name: "Send email" });
    expect(within(dialog).getByLabelText("Recipient")).toHaveValue("sponsor@example.com");
    expect(within(dialog).getByLabelText("Subject (optional)")).toHaveValue("Thank you from Family #3-2");
    const message = (within(dialog).getByLabelText("Message") as HTMLTextAreaElement).value;
    expect(message).toContain("The kids loved the coats!");
    expect(message).toContain("{{image:tok_a}}");
    // The family's name is admin-side only
    expect(message).not.toContain("The Example Family");
  });

  it("leaves the recipient blank for a family with no sponsor", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily({ sponsor: null })));
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Forward" }));

    const dialog = await screen.findByRole("dialog", { name: "Send email" });
    expect(within(dialog).getByLabelText("Recipient")).toHaveValue("");
    expect(dialog).toHaveTextContent("No sponsor on file");
  });

  it("a successful send marks the family forwarded", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    const markSpy = vi.spyOn(api, "adminMarkFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: "2026-12-12T00:00:00Z" });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Forward" }));

    const dialog = await screen.findByRole("dialog", { name: "Send email" });
    await user.click(within(dialog).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(10);
    });
  });

  it("a send to a typed address still marks the family forwarded", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    const markSpy = vi.spyOn(api, "adminMarkFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: "2026-12-12T00:00:00Z" });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Forward" }));

    const dialog = await screen.findByRole("dialog", { name: "Send email" });
    await user.clear(within(dialog).getByLabelText("Recipient"));
    await user.type(within(dialog).getByLabelText("Recipient"), "someone-else@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Send" }));

    // The composer is scoped to one family: sending it forwards that family,
    // whoever the address turned out to be.
    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(10);
    });
  });

  it("a skipped send (unsubscribed) does not mark the family forwarded", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "unsubscribed",
      unsubscribed_emails: [],
      invalid_emails: [],
    });
    const markSpy = vi.spyOn(api, "adminMarkFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: null });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Forward" }));

    const dialog = await screen.findByRole("dialog", { name: "Send email" });
    await user.click(within(dialog).getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalled();
    });
    expect(markSpy).not.toHaveBeenCalled();
  });

  it("mark forwarded calls the endpoint and toasts", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    const markSpy = vi.spyOn(api, "adminMarkFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: "2026-12-12T00:00:00Z" });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    await user.click(within(row).getByRole("button", { name: "Mark forwarded" }));

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(10);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Marked as forwarded");
  });

  it("a forwarded family offers to clear the mark", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(
      listWith(
        makeFamily({
          forwarded_at: "2026-12-12T00:00:00Z",
          pending: false,
        })
      )
    );
    const clearSpy = vi.spyOn(api, "adminClearFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: null });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(row).toHaveTextContent("Forwarded");
    await user.click(within(row).getByRole("button", { name: "Mark unforwarded" }));

    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledWith(10);
    });
  });

  it("a forwarded family with newer material reads as owing again", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(
      listWith(
        makeFamily({
          forwarded_at: "2026-12-12T00:00:00Z",
          pending: true,
        })
      )
    );
    const markSpy = vi.spyOn(api, "adminMarkFamilyForwarded").mockResolvedValue({ family_id: 10, forwarded_at: "2026-12-13T00:00:00Z" });

    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(row).toHaveTextContent("Owes a forward");
    expect(within(row).queryByRole("button", { name: "Mark unforwarded" })).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Mark forwarded" }));

    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(10);
    });
  });

  it("hides Forward when the family has nothing to forward", async () => {
    vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily({ note: null, photos: [] })));
    wrap();

    const row = (await screen.findByText("The Example Family")).closest("tr")!;
    expect(within(row).queryByRole("button", { name: "Forward" })).not.toBeInTheDocument();
  });

  it("ID header cycles sort by display_id", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    wrap();

    let header = await screen.findByRole("button", { name: /Sort by ID/ });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "display_id" }));
    });

    header = await screen.findByRole("button", { name: /Sort by ID/ });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-display_id" }));
    });
  });

  it("Shared header cycles sort by latest_material_at", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(listWith(makeFamily()));
    wrap();

    let header = await screen.findByRole("button", { name: /Sort by Shared/ });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "latest_material_at" }));
    });

    header = await screen.findByRole("button", { name: /Sort by Shared/ });
    await user.click(header);
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-latest_material_at" }));
    });
  });

  it("the pending filter narrows the request", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "adminListFamilyThanks").mockResolvedValue(emptyList);
    wrap();

    const filter = await screen.findByRole("combobox", { name: "Forwarded filter" });
    await user.selectOptions(filter, "pending");
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ pending: true }));
    });
  });
});
