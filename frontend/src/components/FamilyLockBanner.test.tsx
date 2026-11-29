import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FamilyLockBanner } from "./FamilyLockBanner";

describe("FamilyLockBanner", () => {
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    status: "entering_wishes" as const,
    rejectionReason: null,
    onRequestReview: vi.fn(),
    onCancelReview: vi.fn(),
    requestMutPending: false,
    cancelMutPending: false,
  };

  /* ── Editable state (entering wishes, no rejection) ──── */

  it("shows 'add everyone, then click DONE' message in editable state", () => {
    render(<FamilyLockBanner {...defaultProps} />);

    expect(screen.getByText("Add everyone in your family, then click DONE.")).toBeInTheDocument();
  });

  it("shows help text explaining that changes are locked after approval", () => {
    render(<FamilyLockBanner {...defaultProps} />);

    expect(
      screen.getByText(/Click DONE when you are finished adding people and wishes. This sends everything to your referrer\./)
    ).toBeInTheDocument();
    expect(screen.getByText(/After your referrer approves it, you will no longer be able to make changes\./)).toBeInTheDocument();
  });

  it("shows 'DONE' button in editable state", () => {
    render(<FamilyLockBanner {...defaultProps} />);

    expect(screen.getByRole("button", { name: "DONE" })).toBeInTheDocument();
  });

  it("opens confirmation dialog when DONE is clicked", async () => {
    const user = userEvent.setup();
    render(<FamilyLockBanner {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "DONE" }));
    expect(screen.getByText("Send your information to your referrer?")).toBeInTheDocument();
  });

  it("calls onRequestReview after confirming", async () => {
    const user = userEvent.setup();
    render(<FamilyLockBanner {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "DONE" }));
    await user.click(screen.getByRole("button", { name: "Yes, I am done" }));

    expect(defaultProps.onRequestReview).toHaveBeenCalledTimes(1);
  });

  it("closes confirmation dialog when cancelled", async () => {
    const user = userEvent.setup();
    render(<FamilyLockBanner {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "DONE" }));
    expect(screen.getByText("Send your information to your referrer?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByText("Send your information to your referrer?")).not.toBeInTheDocument();
    });
  });

  /* ── Rejected by referrer (entering wishes + rejection) ─ */

  it("shows rejection reason when rejected by referrer", () => {
    render(<FamilyLockBanner {...defaultProps} status="entering_wishes" rejectionReason="Please add more details" />);

    expect(screen.getByText("Please add more details")).toBeInTheDocument();
    expect(screen.getByText("Your referrer sent this back for revisions:")).toBeInTheDocument();
  });

  it("shows 'DONE' button after referrer rejection", () => {
    render(<FamilyLockBanner {...defaultProps} status="entering_wishes" rejectionReason="Needs revision" />);

    expect(screen.getByRole("button", { name: "DONE" })).toBeInTheDocument();
  });

  it("shows re-send confirmation title after referrer rejection", async () => {
    const user = userEvent.setup();
    render(<FamilyLockBanner {...defaultProps} status="entering_wishes" rejectionReason="Needs revision" />);

    await user.click(screen.getByRole("button", { name: "DONE" }));
    expect(screen.getByText("Send your changes to your referrer?")).toBeInTheDocument();
  });

  /* ── Awaiting referrer review (waiting_referrer) ─────── */

  it("shows 'Awaiting referrer review' when waiting on the referrer", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_referrer" />);

    expect(screen.getByText("Awaiting referrer review")).toBeInTheDocument();
  });

  it("shows 'Cancel request' button when awaiting review", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_referrer" />);

    expect(screen.getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
  });

  it("calls onCancelReview when Cancel request is clicked", async () => {
    const user = userEvent.setup();
    render(<FamilyLockBanner {...defaultProps} status="waiting_referrer" />);

    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    expect(defaultProps.onCancelReview).toHaveBeenCalledTimes(1);
  });

  it("does not show 'DONE' button when awaiting review", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_referrer" />);

    expect(screen.queryByRole("button", { name: "DONE" })).not.toBeInTheDocument();
  });

  /* ── Rejected by admin (waiting_admin + rejection) ────── */

  it("shows admin rejection reason", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_admin" rejectionReason="Wishes too vague" />);

    expect(screen.getByText("Wishes too vague")).toBeInTheDocument();
    expect(screen.getByText("Your admin sent this back for revisions:")).toBeInTheDocument();
  });

  it("shows 'Contact your referrer' guidance for admin rejection", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_admin" rejectionReason="Wishes too vague" />);

    expect(screen.getByText("Contact your referrer to make changes.")).toBeInTheDocument();
  });

  it("does not show any action buttons for admin rejection", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_admin" rejectionReason="Wishes too vague" />);

    expect(screen.queryByRole("button", { name: "DONE" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel request" })).not.toBeInTheDocument();
  });

  /* ── Waiting on admin (no rejection) ─────────────────── */

  it("shows locked message when waiting on admin", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_admin" rejectionReason={null} />);

    expect(screen.getByText("Your family profile has been reviewed by your referrer and is now locked.")).toBeInTheDocument();
  });

  /* ── Fully approved ───────────────────────────────────── */

  it("shows fully approved message", () => {
    render(<FamilyLockBanner {...defaultProps} status="fully_approved" rejectionReason={null} />);

    expect(screen.getByText("Your family profile is fully approved and visible to donors. ✨")).toBeInTheDocument();
  });

  /* ── Loading states ─────────────────────────────────────── */

  it("shows loading text on request button when pending", () => {
    render(<FamilyLockBanner {...defaultProps} requestMutPending={true} />);

    expect(screen.getByText("Sending…")).toBeInTheDocument();
  });

  it("shows loading text on cancel button when pending", () => {
    render(<FamilyLockBanner {...defaultProps} status="waiting_referrer" cancelMutPending={true} />);

    expect(screen.getByText("Cancelling…")).toBeInTheDocument();
  });
});
