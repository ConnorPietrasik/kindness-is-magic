import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import { auth } from "../lib/queryKeys";
import type { WishCardFamily, WishCardPerson, WishCardWish } from "../types";
import { buildWishCardsFromGroups } from "./WishCards";
import { WishCardsPage } from "./WishCardsPage";

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const wish = (over: Partial<WishCardWish> = {}): WishCardWish => ({
  id: 1,
  display_id: null,
  type: "practical",
  description: "A warm sweater",
  size: "M",
  color: "Blue",
  purchased_where: null,
  purchaser_note: null,
  ...over,
});

const person = (over: Partial<WishCardPerson> = {}): WishCardPerson => ({
  display_id: "0-1-1",
  given_name: "Alice",
  role: "son",
  age: 8,
  wishes: [],
  ...over,
});

// Two family blocks. Person 1's wishes are deliberately stored fun-first:
// the endpoint sends each person's wishes in card order and the sheet must
// pass that order through untouched (no client-side re-sorting) — this
// proves the received order is what gets rendered. The second block has no
// family wish.
const mockGroups: WishCardFamily[] = [
  {
    display_id: "0-1",
    family_wish: wish({
      id: 99,
      type: "family",
      display_id: "0-1-F",
      description: "A warm winter for everyone.",
      size: null,
      color: null,
    }),
    people: [
      person({
        display_id: "0-1-1",
        given_name: "Alice",
        wishes: [
          wish({ id: 1, type: "fun", display_id: "0-1-1B", description: "A bicycle", size: null, color: "Red" }),
          wish({ id: 2, type: "practical", display_id: "0-1-1A", description: "A warm sweater", size: "M", color: "Blue" }),
        ],
      }),
    ],
  },
  {
    display_id: "0-2",
    family_wish: null,
    people: [
      person({
        display_id: "0-2-1",
        given_name: "Bob",
        role: "daughter",
        age: 20,
        wishes: [wish({ id: 3, type: "adult", display_id: "0-2-1X", description: "A gift card", size: null, color: null })],
      }),
    ],
  },
];

/** Sheet fixture with purchase info set on some wishes (purchase-info option tests) —
    the family wish and the sweater carry both fields, the bicycle only a location. */
const purchaseGroups: WishCardFamily[] = [
  {
    display_id: "0-1",
    family_wish: wish({
      id: 99,
      type: "family",
      display_id: "0-1-F",
      description: "Warmth",
      purchased_where: "Target",
      purchaser_note: "Two boxes",
    }),
    people: [
      person({
        display_id: "0-1-1",
        given_name: "Alice",
        wishes: [
          wish({
            id: 1,
            display_id: "0-1-1A",
            description: "A warm sweater",
            purchased_where: "Walmart",
            purchaser_note: "Got the small one",
          }),
          wish({ id: 2, display_id: "0-1-1B", description: "A bicycle", purchased_where: "Bike Shop" }),
        ],
      }),
    ],
  },
];

/* ------------------------------------------------------------------ */
/* buildWishCardsFromGroups — pure flattening helper                   */
/* ------------------------------------------------------------------ */

describe("buildWishCardsFromGroups", () => {
  it("keeps family block order, family card first in its block, and the received wish order", () => {
    const cards = buildWishCardsFromGroups(mockGroups);
    expect(cards.map((c) => c.key)).toEqual(["99", "1", "2", "3"]);
    expect(cards.map((c) => c.kind)).toEqual(["family", "person", "person", "person"]);
  });

  it("person cards carry the wish display id, role name, age, and wish type", () => {
    const practical = buildWishCardsFromGroups(mockGroups).find((c) => c.description === "A warm sweater");
    expect(practical).toMatchObject({
      kind: "person",
      display_id: "0-1-1A",
      name: "Son Alice",
      age: 8,
      wish_type: "Practical",
      description: "A warm sweater",
      size: "M",
      color: "Blue",
    });
  });

  it("the family card uses the family wish display id and omits name, age, and wish type", () => {
    const [familyCard] = buildWishCardsFromGroups(mockGroups).filter((c) => c.kind === "family");
    expect(familyCard).toMatchObject({
      display_id: "0-1-F",
      name: null,
      age: null,
      wish_type: null,
      description: "A warm winter for everyone.",
    });
  });

  it("omits the family card for blocks without an assigned family wish", () => {
    const cards = buildWishCardsFromGroups(mockGroups);
    // First block: family card + Alice's two cards — the second block starts at index 3
    const secondBlock = cards.slice(3);
    expect(secondBlock.map((c) => c.kind)).toEqual(["person"]);
  });

  it("omits the wish type label on adult cards", () => {
    const adultCard = buildWishCardsFromGroups(mockGroups).find((c) => c.description === "A gift card");
    expect(adultCard).toMatchObject({ kind: "person", age: 20, wish_type: null });
  });

  it("falls back to the owner's display id when a wish has none", () => {
    const groups: WishCardFamily[] = [
      { display_id: "0-3", family_wish: null, people: [person({ display_id: "0-3-1", wishes: [wish({ display_id: null })] })] },
    ];
    const cards = buildWishCardsFromGroups(groups);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.display_id).toBe("0-3-1");
  });

  it("handles an empty response", () => {
    expect(buildWishCardsFromGroups([])).toEqual([]);
  });

  it("passes the purchase-tracking fields through to the cards", () => {
    const cards = buildWishCardsFromGroups(purchaseGroups);
    expect(cards.find((c) => c.kind === "family")).toMatchObject({ purchased_where: "Target", purchaser_note: "Two boxes" });
    expect(cards.find((c) => c.description === "A warm sweater")).toMatchObject({
      purchased_where: "Walmart",
      purchaser_note: "Got the small one",
    });
    expect(cards.find((c) => c.description === "A bicycle")).toMatchObject({ purchased_where: "Bike Shop", purchaser_note: null });
  });
});

/* ------------------------------------------------------------------ */
/* Page rendering                                                      */
/* ------------------------------------------------------------------ */

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Renders the shared page (wired like the purchaser page) inside router +
    query + auth providers (logged out). */
const renderPage = (listFn: (wishIds?: number[]) => Promise<WishCardFamily[]>, url = "/purchaser/wish-cards") => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, null);
  return render(
    <MemoryRouter initialEntries={[url]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <WishCardsPage listFn={listFn} queryKey={["testWishCards"]} backTo="/purchaser/assigned-gifts" backLabel="Assigned Gifts" />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

describe("WishCardsPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("renders one card per wish across both family blocks", async () => {
    renderPage(() => Promise.resolve(mockGroups));

    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(4);
    // Alice has two wishes — one card each
    expect(screen.getAllByRole("heading", { name: "Son Alice" })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Daughter Bob" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Family Wish" })).toBeInTheDocument();
  });

  it("shows the wish display id on the card", async () => {
    renderPage(() => Promise.resolve(mockGroups));

    const description = await screen.findByText("A warm sweater");
    const card = description.closest("article");
    expect(card).toHaveTextContent("#0-1-1A");
    expect(card).toHaveTextContent("Age 8 · Practical");
  });

  it("links back to the assigned-gifts list and prints the sheet from the Print button", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    renderPage(() => Promise.resolve(mockGroups));

    const backLink = await screen.findByRole("link", { name: "← Assigned Gifts" });
    expect(backLink).toHaveAttribute("href", "/purchaser/assigned-gifts");

    await user.click(screen.getByRole("button", { name: "🖨️ Print" }));
    expect(printSpy).toHaveBeenCalledOnce();
  });

  it("offers the print layout options and switches the sheet grid to compact", async () => {
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    const select = await screen.findByRole("combobox", { name: "Print layout" });
    expect(select).toHaveValue("standard");

    await user.selectOptions(select, "compact");
    const grid = view.container.querySelector(".wish-cards-grid");
    expect(grid).toHaveClass("wish-cards-grid--compact");

    await user.selectOptions(select, "dense");
    expect(grid).toHaveClass("wish-cards-grid--dense");
    expect(grid).not.toHaveClass("wish-cards-grid--compact");

    await user.selectOptions(select, "standard");
    expect(grid).not.toHaveClass("wish-cards-grid--compact");
    expect(grid).not.toHaveClass("wish-cards-grid--dense");
  });

  it("shows the empty state when no wishes are assigned", async () => {
    renderPage(() => Promise.resolve([]));

    await screen.findByText("No wishes to print yet.");
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });

  it("shows the error state when the request fails", async () => {
    renderPage(() => Promise.reject(new Error("Network Error")));

    await screen.findByRole("heading", { name: "Unable to Load Wish Cards" });
    expect(screen.getByText("Network Error")).toBeInTheDocument();
  });

  it("passes the wish_ids URL selection to listFn and shows the selected copy", async () => {
    const listFn = vi.fn(() => Promise.resolve(mockGroups));
    renderPage(listFn, "/purchaser/wish-cards?wish_ids=1,2");

    await screen.findAllByRole("article");
    expect(listFn).toHaveBeenCalledWith([1, 2]);
    expect(screen.getByText(/One card per selected wish/)).toBeInTheDocument();
  });

  it("calls listFn with no selection when the param is absent", async () => {
    const listFn = vi.fn(() => Promise.resolve(mockGroups));
    renderPage(listFn);

    await screen.findAllByRole("article");
    expect(listFn).toHaveBeenCalledWith(undefined);
    expect(screen.queryByText(/One card per selected wish/)).not.toBeInTheDocument();
  });

  it("drops non-numeric ids from the param", async () => {
    const listFn = vi.fn(() => Promise.resolve(mockGroups));
    renderPage(listFn, "/purchaser/wish-cards?wish_ids=1,abc,2");

    await screen.findAllByRole("article");
    expect(listFn).toHaveBeenCalledWith([1, 2]);
  });

  it("treats a whitespace-only wish_ids param as no selection", async () => {
    const listFn = vi.fn(() => Promise.resolve([]));
    renderPage(listFn, "/purchaser/wish-cards?wish_ids=%20%20");

    // Empty parse collapses to undefined — same fetch as no param
    expect(listFn).toHaveBeenCalledWith(undefined);
    await screen.findByText("No wishes to print yet.");
    expect(screen.getByText("No wishes are assigned to you right now.")).toBeInTheDocument();
  });

  it("shows the selection empty state when a non-empty selection returns no cards", async () => {
    renderPage(() => Promise.resolve([]), "/purchaser/wish-cards?wish_ids=1");

    await screen.findByText("No cards to print.");
    expect(screen.getByText("The wish selection is empty.")).toBeInTheDocument();
  });

  it("hides the purchase info lines by default (option off)", async () => {
    renderPage(() => Promise.resolve(purchaseGroups));

    await screen.findAllByRole("article");
    expect(screen.getByRole("checkbox", { name: "Include purchase info" })).not.toBeChecked();
    expect(screen.queryByText("Purchased where: Walmart")).not.toBeInTheDocument();
    expect(screen.queryByText("Purchaser note: Got the small one")).not.toBeInTheDocument();
  });

  it("shows both purchase lines on every card when the option is checked, pre-filled where set", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(purchaseGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Include purchase info" }));
    // Person card with both fields set shows the values
    const sweaterCard = screen.getByText("A warm sweater").closest("article");
    expect(sweaterCard).toHaveTextContent("Purchased where: Walmart");
    expect(sweaterCard).toHaveTextContent("Purchaser note: Got the small one");
    // A missing value leaves the label bare for handwriting
    const bicycleCard = screen.getByText("A bicycle").closest("article");
    expect(bicycleCard).toHaveTextContent("Purchased where: Bike Shop");
    expect(bicycleCard).toHaveTextContent("Purchaser note:");
    // The family card carries its own lines
    expect(screen.getByText("Purchased where: Target")).toBeInTheDocument();
    expect(screen.getByText("Purchaser note: Two boxes")).toBeInTheDocument();
  });

  it("shows bare purchase labels on cards with no purchase info when the option is checked", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(mockGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Include purchase info" }));
    // Every card (1 family + 3 person) gets both handwriting lines
    expect(screen.getAllByText("Purchased where:")).toHaveLength(4);
    expect(screen.getAllByText("Purchaser note:")).toHaveLength(4);
  });
});
