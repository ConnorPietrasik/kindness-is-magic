import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { ClaimBadge } from "./ClaimBadge";

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe("ClaimBadge", () => {
  afterEach(() => cleanup());

  it("renders status and commitment type", () => {
    wrap(<ClaimBadge status="active" commitmentType="monthly" />);

    expect(screen.getByText("active — monthly")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders the donor name when provided", () => {
    wrap(<ClaimBadge status="active" commitmentType="monthly" donorName="Donor Dan" />);

    expect(screen.getByText("active — monthly")).toBeInTheDocument();
    expect(screen.getByText("(Donor Dan)")).toBeInTheDocument();
  });

  it("links to the claim detail page when a claim id exists", () => {
    wrap(<ClaimBadge status="active" commitmentType="full" donorName="Donor Dan" claimId={5} />);

    const link = screen.getByRole("link", { name: /active — full/ });
    expect(link).toHaveAttribute("href", "/donor/claims/5");
    expect(link).toHaveTextContent("(Donor Dan)");
  });

  it("uses the fulfilled style for fulfilled claims", () => {
    wrap(<ClaimBadge status="fulfilled" commitmentType="full" />);

    expect(screen.getByText("fulfilled — full")).toHaveClass("bg-gray-100", "text-gray-600");
  });

  it("uses the active style for active claims", () => {
    wrap(<ClaimBadge status="active" commitmentType="full" />);

    expect(screen.getByText("active — full")).toHaveClass("bg-emerald-100", "text-emerald-800");
  });

  it("uses the amber style for pending (cash, unpaid) claims", () => {
    wrap(<ClaimBadge status="pending" commitmentType="cash" />);

    expect(screen.getByText("pending — cash")).toHaveClass("bg-amber-100", "text-amber-800");
  });

  it("falls back to the default style for unknown statuses", () => {
    wrap(<ClaimBadge status="weird" commitmentType="full" />);

    expect(screen.getByText("weird — full")).toHaveClass("bg-blue-100", "text-blue-800");
  });

  describe("iconOnly", () => {
    it("renders the gift emoji as a labeled link to the claim detail", () => {
      wrap(<ClaimBadge status="active" commitmentType="gifts" claimId={5} iconOnly />);

      const link = screen.getByRole("link", { name: "Gift-sponsored" });
      expect(link).toHaveAttribute("href", "/donor/claims/5");
      expect(link).toHaveAttribute("title", "Gift-sponsored — view sponsorship");
      expect(link).toHaveTextContent("🎁");
      expect(screen.getByRole("img", { name: "Gift-sponsored" })).toBeInTheDocument();
    });

    it("renders the cash emoji with the amber pending style and label", () => {
      wrap(<ClaimBadge status="pending" commitmentType="cash" claimId={6} iconOnly />);

      const link = screen.getByRole("link", { name: "Cash sponsorship awaiting payment" });
      expect(link).toHaveClass("bg-amber-100");
      expect(link).toHaveTextContent("💰");
    });

    it("renders the gray fulfilled style", () => {
      wrap(<ClaimBadge status="fulfilled" commitmentType="gifts" claimId={7} iconOnly />);

      expect(screen.getByRole("link", { name: "Gift-sponsored" })).toHaveClass("bg-gray-100");
    });

    it("treats any non-gift commitment as cash", () => {
      wrap(<ClaimBadge status="active" commitmentType="" iconOnly />);

      expect(screen.getByRole("img", { name: "Cash-sponsored" })).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });

    it("renders a plain span when there is no claim id to link to", () => {
      wrap(<ClaimBadge status="active" commitmentType="gifts" iconOnly />);

      expect(screen.getByRole("img", { name: "Gift-sponsored" })).toBeInTheDocument();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });
  });
});
