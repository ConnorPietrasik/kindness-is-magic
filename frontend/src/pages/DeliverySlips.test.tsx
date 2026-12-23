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
import type { DeliveryFamilySummary } from "../types";
import DeliverySlips from "./DeliverySlips";

/* ------------------------------------------------------------------ */
// Fixtures
/* ------------------------------------------------------------------ */

const mockFamily: DeliveryFamilySummary = {
  id: 5,
  display_id: "3-1",
  family_name: "The Johnsons",
  address: "123 Main St",
  phone_number: "555-0100",
  contact_name: "Alice Johnson",
  delivery_method: null,
  delivery_date: null,
  delivery_time: null,
  handed_off_at: null,
  person_count: 3,
  gift_count: 3,
};

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (ui: React.ReactElement) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/delivery/delivery-slips"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>{ui}</AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/* ------------------------------------------------------------------ */
// Tests
/* ------------------------------------------------------------------ */

describe("DeliverySlips", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("renders assigned family data on the slip card", async () => {
    vi.spyOn(api, "deliveryListFamilies").mockResolvedValue([mockFamily]);

    wrap(<DeliverySlips />);

    await waitFor(() => {
      expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    });
    expect(screen.getByText("123 Main St")).toBeInTheDocument();
    expect(screen.getByText("Alice Johnson")).toBeInTheDocument();
    expect(screen.getByText("555-0100")).toBeInTheDocument();
  });

  it("defaults slip size to compact and switches to full", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "deliveryListFamilies").mockResolvedValue([mockFamily]);

    const { container } = wrap(<DeliverySlips />);

    await screen.findByText("The Johnsons");

    const sizeSelect = screen.getByRole("combobox", { name: "Slip size" });
    expect(sizeSelect).toHaveValue("compact");
    expect(container.querySelector(".delivery-slip-list")).toHaveClass("delivery-slip-list--compact");

    await user.selectOptions(sizeSelect, "full");

    expect(sizeSelect).toHaveValue("full");
    expect(container.querySelector(".delivery-slip-list")).toHaveClass("delivery-slip-list--full");
    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
  });

  it("shows the empty state when no families are assigned", async () => {
    vi.spyOn(api, "deliveryListFamilies").mockResolvedValue([]);

    wrap(<DeliverySlips />);

    expect(await screen.findByText("No delivery slips found.")).toBeInTheDocument();
    expect(screen.getByText("No families are assigned to you yet.")).toBeInTheDocument();
  });
});
