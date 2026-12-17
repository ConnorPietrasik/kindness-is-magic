import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import type { MessageBlock } from "../lib/emailPreview";
import { MessageBlocks } from "./MessageBlocks";

function wrap(blocks: MessageBlock[], options: { altFor?: (token: string) => string; unresolvedLabel?: string } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastContainer>
        <MessageBlocks blocks={blocks} altFor={options.altFor} unresolvedLabel={options.unresolvedLabel} />
      </ToastContainer>
    </QueryClientProvider>
  );
}

/** jsdom never loads an image, so a test that wants the failure path fires it. */
function getImage(): HTMLImageElement {
  const image = document.querySelector("img");
  if (!image) throw new Error("no image rendered");
  return image;
}

function failImageLoad() {
  getImage().dispatchEvent(new Event("error"));
}

describe("MessageBlocks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("renders a text block's lines with breaks between them", () => {
    wrap([{ kind: "text", lines: ["Meet me at", "the corner"] }]);
    const paragraph = screen.getByText(/Meet me at/);
    expect(paragraph).toBeInTheDocument();
    expect(paragraph.querySelectorAll("br")).toHaveLength(1);
  });

  it("renders one paragraph per text block", () => {
    wrap([
      { kind: "text", lines: ["First"] },
      { kind: "text", lines: ["Second"] },
    ]);
    expect(document.querySelectorAll("p")).toHaveLength(2);
  });

  it("renders a picture from its token, with the library label as alt text", () => {
    wrap([{ kind: "image", token: "tok_abc123" }], { altFor: () => "Dropoff location" });
    const image = getImage();
    expect(image).toHaveAttribute("src", "/api/email-images/tok_abc123");
    expect(image).toHaveAttribute("alt", "Dropoff location");
  });

  it("prefers the block's own alt text (the sent-log view's case)", () => {
    wrap([{ kind: "image", token: "tok_abc123", alt: "Saved alt" }], { altFor: () => "Library label" });
    expect(getImage()).toHaveAttribute("alt", "Saved alt");
  });

  it("falls back to an empty alt when nothing names the picture", () => {
    wrap([{ kind: "image", token: "tok_abc123" }]);
    expect(getImage()).toHaveAttribute("alt", "");
  });

  it("swaps a picture that won't load for a placeholder", async () => {
    const user = userEvent.setup();
    wrap([{ kind: "image", token: "tok_gone99" }]);
    failImageLoad();
    await user.click(document.body);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("This image is no longer available.")).toBeInTheDocument();
  });

  it("shows the caller's placeholder text instead", async () => {
    const user = userEvent.setup();
    wrap([{ kind: "image", token: "tok_gone99" }], { unresolvedLabel: "Picture removed from the library." });
    failImageLoad();
    await user.click(document.body);
    expect(screen.getByText("Picture removed from the library.")).toBeInTheDocument();
  });

  it("does not carry a failed picture's placeholder over to the next one", async () => {
    const user = userEvent.setup();
    const { rerender } = wrap([{ kind: "image", token: "tok_gone99" }]);
    failImageLoad();
    await user.click(document.body);
    expect(screen.getByText("This image is no longer available.")).toBeInTheDocument();

    // The message is edited under the same block position: a different picture
    // must render, not inherit the placeholder the last one earned.
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastContainer>
          <MessageBlocks blocks={[{ kind: "image", token: "tok_fresh1" }]} />
        </ToastContainer>
      </QueryClientProvider>
    );
    expect(getImage()).toHaveAttribute("src", "/api/email-images/tok_fresh1");
  });
});
