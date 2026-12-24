import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import type { EmailImage } from "../types";
import { EmailImagePicker } from "./EmailImagePicker";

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

const OTHER: EmailImage = { ...IMAGE, id: 2, url_token: "tok_other02", label: "Parking lot", size_bytes: 512 * 1024 };

function wrap(onInsert = vi.fn(), images: EmailImage[] = [IMAGE, OTHER], open = true) {
  vi.spyOn(api, "adminListEmailImages").mockResolvedValue({ images });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ToastContainer>
        <EmailImagePicker open={open} onClose={vi.fn()} onInsert={onInsert} />
      </ToastContainer>
    </QueryClientProvider>
  );
  return { onInsert, ...utils };
}

describe("EmailImagePicker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("lists the library with each picture's label and size", async () => {
    wrap();
    expect(await screen.findByAltText("Warehouse front")).toBeInTheDocument();
    expect(screen.getByAltText("Parking lot")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    wrap(vi.fn(), [IMAGE, OTHER], false);
    expect(screen.queryByText("Insert image")).not.toBeInTheDocument();
  });

  it("hands the chosen picture's marker to the composer", async () => {
    const user = userEvent.setup();
    const { onInsert } = wrap();
    await user.click(await screen.findByAltText("Parking lot"));
    expect(onInsert).toHaveBeenCalledWith("{{image:tok_other02}}");
  });

  it("filters by the search box", async () => {
    const user = userEvent.setup();
    wrap();
    await screen.findByAltText("Warehouse front");
    await user.type(screen.getByLabelText("Search"), "parking");
    expect(screen.queryByAltText("Warehouse front")).not.toBeInTheDocument();
    expect(screen.getByAltText("Parking lot")).toBeInTheDocument();
  });

  it("says so when the library is empty", async () => {
    wrap(vi.fn(), []);
    expect(await screen.findByText(/No images yet/)).toBeInTheDocument();
  });

  it("asks for the name, then uploads and inserts what came back", async () => {
    const user = userEvent.setup();
    const { onInsert } = wrap();
    const createSpy = vi.spyOn(api, "adminCreateEmailImage").mockResolvedValue(IMAGE);
    await screen.findByAltText("Warehouse front");

    const file = new File([new Uint8Array(64)], "dropoff photo.png", { type: "image/png" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);

    // The name prompt comes before the upload, pre-filled from the file's stem.
    const name = await screen.findByLabelText("Name");
    expect(name).toHaveValue("dropoff photo");
    await user.clear(name);
    await user.type(name, "Dropoff at the blue house");
    await user.click(screen.getByRole("button", { name: "Upload" }));

    await waitFor(() => expect(createSpy).toHaveBeenCalled());
    const payload = createSpy.mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    expect(payload?.label).toBe("Dropoff at the blue house");
    expect(payload?.data_base64).toBeTruthy();
    expect(onInsert).toHaveBeenCalledWith("{{image:tok_dropoff1}}");
  });

  it("uploads nothing when the name prompt is canceled", async () => {
    const user = userEvent.setup();
    const { onInsert } = wrap();
    const createSpy = vi.spyOn(api, "adminCreateEmailImage");
    await screen.findByAltText("Warehouse front");

    const file = new File([new Uint8Array(64)], "dropoff photo.png", { type: "image/png" });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(createSpy).not.toHaveBeenCalled();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it("refuses a file that isn't a picture we serve", async () => {
    wrap();
    await screen.findByAltText("Warehouse front");
    const createSpy = vi.spyOn(api, "adminCreateEmailImage");

    const file = new File([new Uint8Array(16)], "map.pdf", { type: "application/pdf" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    // Set the value directly rather than with user.upload: that helper filters
    // on the accept attribute, and the guard under test is ours, not the
    // browser's.
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));

    // Refused at pick time — no name prompt, no upload.
    expect(await screen.findByText(/Only PNG, JPEG, GIF, and WebP/)).toBeInTheDocument();
    expect(createSpy).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
});
