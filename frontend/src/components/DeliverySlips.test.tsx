import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeliverySlipItem } from "../types";
import { DeliverySlipsView } from "./DeliverySlips";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const makeSlip = (overrides: Partial<DeliverySlipItem> = {}): DeliverySlipItem => ({
  id: 5,
  display_id: "3-1",
  family_name: "The Johnsons",
  address: "123 Main St",
  contact_name: "Alice Johnson",
  phone_number: "555-0100",
  delivery_method: null,
  delivery_date: null,
  delivery_time: null,
  gift_count: 3,
  ...overrides,
});

const renderView = (props: Partial<Parameters<typeof DeliverySlipsView>[0]> = {}) =>
  render(<DeliverySlipsView data={undefined} isError={false} error={null} emptyMessage="No verified families yet." {...props} />);

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("DeliverySlipsView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  // The width probe reads offsetWidth of the hidden measurement box, which
  // is always 0 in jsdom — mock it to simulate card content of a given width.
  const mockMeasuredWidth = (width: number) => vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);

  // jsdom ≥31 serializes unitless zero lengths with units everywhere
  // (minmax(0, …) → minmax(0px, …), margin: 0 → margin: 0px); strip the unit
  // back off zeros so assertions match the authored form regardless of where
  // the zero appears. Nonzero px values (none are asserted here) are untouched.
  const gridStyle = (container: HTMLElement) =>
    (container.querySelector(".delivery-slip-list")?.getAttribute("style") ?? "").replace(/\b0px\b/g, "0");

  it("uses three columns for narrow cards", () => {
    mockMeasuredWidth(100);
    const { container } = renderView({ data: [makeSlip()] });

    expect(gridStyle(container)).toContain("repeat(3, minmax(0, max-content))");
  });

  it("drops to two columns when the longest card is too wide for three", () => {
    mockMeasuredWidth(300);
    const { container } = renderView({ data: [makeSlip()] });

    expect(gridStyle(container)).toContain("repeat(2, minmax(0, max-content))");
  });

  it("drops to one column when the longest card is too wide for two", () => {
    mockMeasuredWidth(500);
    const { container } = renderView({ data: [makeSlip()] });

    expect(gridStyle(container)).toContain("repeat(1, minmax(0, max-content))");
  });

  it("defaults to the compact size", () => {
    const { container } = renderView({ data: [makeSlip()] });

    expect(container.querySelector(".delivery-slip-list")).toHaveClass("delivery-slip-list--compact");
  });

  it("full size fills the page: one full-width column, tall card, large spread-out type, without the width probe", () => {
    mockMeasuredWidth(100);
    const { container } = renderView({ data: [makeSlip()], size: "full" });

    expect(gridStyle(container)).toContain("minmax(0, 1fr)");
    expect(container.querySelector(".delivery-slip-list")).toHaveClass("delivery-slip-list--full");
    const card = container.querySelector(".delivery-slip-card");
    expect(card).toHaveClass("flex", "min-h-[80vh]", "flex-col");
    expect(container.querySelector(".delivery-slip-family-id")).toHaveClass("text-8xl");
    const fields = container.querySelector(".delivery-slip-fields");
    expect(fields).toHaveClass("flex-1", "justify-between", "text-4xl");
    // Print CSS stretches the card to (just under) a full printable page
    expect(document.querySelector("style")?.textContent).toContain("min-height: 10.3in");
    expect(document.querySelector(".delivery-slip-measure")).not.toBeInTheDocument();
    expect(screen.getAllByText("The Johnsons")).toHaveLength(1);
  });

  it("full size renders every slip once", () => {
    renderView({
      data: [makeSlip(), makeSlip({ id: 6, display_id: "3-2", family_name: "The Smiths" })],
      size: "full",
    });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.getByText("The Smiths")).toBeInTheDocument();
  });

  it("removes the width probe after measuring (no duplicated text in the DOM)", () => {
    mockMeasuredWidth(100);
    renderView({ data: [makeSlip()] });

    expect(document.querySelector(".delivery-slip-measure")).not.toBeInTheDocument();
    expect(screen.getAllByText("The Johnsons")).toHaveLength(1);
  });

  it("renders display ID, family, address, contact, and phone", () => {
    renderView({ data: [makeSlip()] });

    expect(screen.getByText("3-1")).toBeInTheDocument();
    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.getByText("123 Main St")).toBeInTheDocument();
    expect(screen.getByText("Alice Johnson")).toBeInTheDocument();
    expect(screen.getByText("555-0100")).toBeInTheDocument();
  });

  it("renders the gift count, including zero", () => {
    const { rerender } = renderView({ data: [makeSlip({ gift_count: 3 })] });

    expect(screen.getByText("Gifts:")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();

    rerender(
      <DeliverySlipsView data={[makeSlip({ gift_count: 0 })]} isError={false} error={null} emptyMessage="No verified families yet." />
    );
    expect(screen.getByText("Gifts:")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("renders multiple slips", () => {
    renderView({
      data: [
        makeSlip(),
        makeSlip({
          id: 6,
          display_id: "3-2",
          family_name: "The Smiths",
          address: "456 Oak Ave",
          contact_name: "Bob Smith",
          phone_number: "555-0200",
        }),
      ],
    });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.getByText("The Smiths")).toBeInTheDocument();
  });

  it("omits the phone line when phone_number is empty", () => {
    renderView({ data: [makeSlip({ phone_number: "" })] });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.queryByText("Phone:")).not.toBeInTheDocument();
  });

  it("renders the delivery method when set", () => {
    renderView({ data: [makeSlip({ delivery_method: "pickup" })] });

    expect(screen.getByText("Method:")).toBeInTheDocument();
    expect(screen.getByText("Pickup")).toBeInTheDocument();
  });

  it("omits the method line when delivery_method is null", () => {
    renderView({ data: [makeSlip({ delivery_method: null })] });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.queryByText("Method:")).not.toBeInTheDocument();
  });

  it("renders the delivery schedule when set", () => {
    renderView({ data: [makeSlip({ delivery_date: "2026-12-15", delivery_time: "morning" })] });

    expect(screen.getByText("Delivery:")).toBeInTheDocument();
    expect(screen.getByText(/Dec 15, 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Morning/)).toBeInTheDocument();
  });

  it("omits the delivery line when the schedule is unset", () => {
    renderView({ data: [makeSlip()] });

    expect(screen.queryByText("Delivery:")).not.toBeInTheDocument();
  });

  it("shows the empty state with the provided message", () => {
    renderView({ data: [], emptyMessage: "No verified families without a delivery person yet." });

    expect(screen.getByText("No delivery slips found.")).toBeInTheDocument();
    expect(screen.getByText("No verified families without a delivery person yet.")).toBeInTheDocument();
  });

  it("shows the error state with API detail on failure", () => {
    const error = new Error("Request failed with status code 400") as Error & { response?: { data?: { detail?: string } } };
    error.response = { data: { detail: "scope must be one of: all, assigned, unassigned" } };
    renderView({ isError: true, error });

    expect(screen.getByText("scope must be one of: all, assigned, unassigned")).toBeInTheDocument();
  });

  it("shows the fallback message when the error has no detail", () => {
    renderView({ isError: true, error: new Error("Network Error") });

    expect(screen.getByText("Network Error")).toBeInTheDocument();
  });

  it("shows the fallback message when there is no error object", () => {
    renderView({ isError: true });

    expect(screen.getByText("Unable to load delivery slips. Please try again.")).toBeInTheDocument();
  });
});
