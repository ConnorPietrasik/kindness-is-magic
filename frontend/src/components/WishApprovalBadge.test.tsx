import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WishApprovalBadge } from "./WishApprovalBadge";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("WishApprovalBadge", () => {
  describe("labels and colors", () => {
    it("renders 'Entering wishes' for entering_wishes", () => {
      render(<WishApprovalBadge status="entering_wishes" />);
      expect(screen.getByText("Entering wishes")).toBeInTheDocument();
    });

    it("renders 'Waiting referrer' for waiting_referrer", () => {
      render(<WishApprovalBadge status="waiting_referrer" />);
      expect(screen.getByText("Waiting referrer")).toBeInTheDocument();
    });

    it("renders 'Waiting admin' for waiting_admin", () => {
      render(<WishApprovalBadge status="waiting_admin" />);
      expect(screen.getByText("Waiting admin")).toBeInTheDocument();
    });

    it("renders 'Fully approved' for fully_approved", () => {
      render(<WishApprovalBadge status="fully_approved" />);
      expect(screen.getByText("Fully approved")).toBeInTheDocument();
    });

    it("uses gray colors for entering_wishes", () => {
      const { container } = render(<WishApprovalBadge status="entering_wishes" />);
      expect(container.firstChild).toHaveClass("bg-gray-100", "text-gray-600");
    });

    it("uses blue colors for waiting_referrer", () => {
      const { container } = render(<WishApprovalBadge status="waiting_referrer" />);
      expect(container.firstChild).toHaveClass("bg-blue-100", "text-blue-700");
    });

    it("uses amber colors for waiting_admin", () => {
      const { container } = render(<WishApprovalBadge status="waiting_admin" />);
      expect(container.firstChild).toHaveClass("bg-amber-100", "text-amber-700");
    });

    it("uses emerald colors for fully_approved", () => {
      const { container } = render(<WishApprovalBadge status="fully_approved" />);
      expect(container.firstChild).toHaveClass("bg-emerald-100", "text-emerald-700");
    });
  });
});
