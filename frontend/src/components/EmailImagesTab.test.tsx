import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { EMAIL_IMAGE_LABEL_MAX_LENGTH } from "../lib/emailPreview";
import type { EmailImage } from "../types";
import { EmailImagesTab } from "./EmailImagesTab";

const IMAGE: EmailImage = {
  id: 1,
  url_token: "tok_dropoff1",
  label: "Warehouse front",
  content_type: "image/png",
  size_bytes: 2048,
  created_at: "2026-12-01T12:00:00Z",
  created_by_name: "Admin",
  family_id: null,
  family_name: null,
  donor_consent: false,
  public_consent: false,
};

function wrap(images: EmailImage[] = [IMAGE]) {
  vi.spyOn(api, "adminListEmailImages").mockResolvedValue({ images });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastContainer>
        <EmailImagesTab />
      </ToastContainer>
    </QueryClientProvider>
  );
}

describe("EmailImagesTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("shows each picture with its name, uploader, and size", async () => {
    wrap();
    expect(await screen.findByAltText("Warehouse front")).toBeInTheDocument();
    expect(screen.getByText(/2 KB/)).toBeInTheDocument();
    expect(screen.getByText(/Admin/)).toBeInTheDocument();
  });

  it("says so when the library is empty", async () => {
    wrap([]);
    expect(await screen.findByText(/No images yet/)).toBeInTheDocument();
  });

  it("filters by name", async () => {
    const user = userEvent.setup();
    wrap([IMAGE, { ...IMAGE, id: 2, url_token: "tok_lot0002", label: "Parking lot" }]);
    await screen.findByAltText("Warehouse front");

    await user.type(screen.getByLabelText("Search images"), "parking");
    expect(screen.queryByAltText("Warehouse front")).not.toBeInTheDocument();
    expect(screen.getByAltText("Parking lot")).toBeInTheDocument();
  });

  it("asks for the name, uploads the picture, and says it is ready to use", async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, "adminCreateEmailImage").mockResolvedValue(IMAGE);
    wrap([]);

    const file = new File([new Uint8Array(64)], "dropoff.png", { type: "image/png" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);

    // The name prompt comes before the upload, pre-filled from the file's stem.
    expect(await screen.findByLabelText("Name")).toHaveValue("dropoff");
    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0]?.[0].label).toBe("dropoff");
    expect(await screen.findByText(/Image uploaded/)).toBeInTheDocument();
  });

  it("uploads nothing when the name prompt is canceled", async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, "adminCreateEmailImage");
    wrap([]);

    const file = new File([new Uint8Array(64)], "dropoff.png", { type: "image/png" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(createSpy).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("truncates a filename the library's name cap won't take", async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, "adminCreateEmailImage").mockResolvedValue(IMAGE);
    wrap([]);

    // The prompt's pre-fill is cut to the backend's label cap, so an
    // over-long filename can't fail the upload with a validation error
    // naming no field.
    const file = new File([new Uint8Array(64)], `${"warehouse-front-".repeat(20)}.png`, { type: "image/png" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);

    const nameInput = (await screen.findByLabelText("Name")) as HTMLInputElement;
    expect(nameInput.value).toHaveLength(EMAIL_IMAGE_LABEL_MAX_LENGTH);
    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    expect(createSpy.mock.calls[0]?.[0].label).toHaveLength(EMAIL_IMAGE_LABEL_MAX_LENGTH);
  });

  it("confirms a delete and says emails already using it lose the picture", async () => {
    const user = userEvent.setup();
    const deleteSpy = vi.spyOn(api, "adminDeleteEmailImage").mockResolvedValue(undefined);
    wrap();
    await screen.findByAltText("Warehouse front");

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/friendly placeholder instead of the picture/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(1));
    // The confirmation closes once the delete lands — not before, and not left open.
    await waitFor(() => expect(screen.queryByText(/Yes, delete/)).not.toBeInTheDocument());
  });

  it("renames a picture through the dialog", async () => {
    const user = userEvent.setup();
    const updateSpy = vi.spyOn(api, "adminUpdateEmailImage").mockResolvedValue({ ...IMAGE, label: "Blue house" });
    wrap();
    await screen.findByAltText("Warehouse front");

    await user.click(screen.getByRole("button", { name: "Rename" }));
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Blue house");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(1, { label: "Blue house" }));
    await waitFor(() => expect(screen.queryByLabelText("Name")).not.toBeInTheDocument());
  });
});
