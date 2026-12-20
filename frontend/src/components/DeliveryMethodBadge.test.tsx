import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DeliveryMethodBadge } from "./DeliveryMethodBadge";

afterEach(() => {
  cleanup();
});

describe("DeliveryMethodBadge", () => {
  it("renders 'Pickup' with blue styling", () => {
    render(<DeliveryMethodBadge method="pickup" />);
    const badge = screen.getByText("Pickup");
    expect(badge).toHaveClass("bg-blue-100", "text-blue-700");
  });

  it("renders 'Delivery' with violet styling", () => {
    render(<DeliveryMethodBadge method="delivery" />);
    const badge = screen.getByText("Delivery");
    expect(badge).toHaveClass("bg-violet-100", "text-violet-700");
  });

  it("renders 'Other' with gray styling", () => {
    render(<DeliveryMethodBadge method="other" />);
    const badge = screen.getByText("Other");
    expect(badge).toHaveClass("bg-gray-100", "text-gray-600");
  });
});
