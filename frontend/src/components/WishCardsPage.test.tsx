import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import { auth } from "../lib/queryKeys";
import type { WishCardFamily, WishCardPerson, WishCardWish } from "../types";
import { buildWishCardsFromGroups, chunkCards, splitPreprintedIds } from "./WishCards";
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
  printed_at: null,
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

/** Sheet fixture with two wishes already marked printed (mark-unprinted action tests). */
const printedGroups: WishCardFamily[] = [
  {
    display_id: "0-1",
    family_wish: wish({
      id: 99,
      type: "family",
      display_id: "0-1-F",
      description: "A warm winter for everyone.",
      size: null,
      color: null,
      printed_at: "2026-06-01T09:00:00Z",
    }),
    people: [
      person({
        display_id: "0-1-1",
        given_name: "Alice",
        wishes: [
          wish({ id: 1, type: "fun", display_id: "0-1-1B", description: "A bicycle", size: null, color: "Red" }),
          wish({
            id: 2,
            type: "practical",
            display_id: "0-1-1A",
            description: "A warm sweater",
            size: "M",
            color: "Blue",
            printed_at: "2026-06-01T09:00:00Z",
          }),
        ],
      }),
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Pre-printed overlay helpers — pure functions                        */
/* ------------------------------------------------------------------ */

describe("splitPreprintedIds", () => {
  it("splits a person wish id into the family id and the scoped id", () => {
    expect(splitPreprintedIds("3-2-1A")).toEqual({ familyId: "3-2", scopedId: "1A" });
    expect(splitPreprintedIds("3-2-10B")).toEqual({ familyId: "3-2", scopedId: "10B" });
  });

  it("splits a family wish id to the bare F", () => {
    expect(splitPreprintedIds("3-2-F")).toEqual({ familyId: "3-2", scopedId: "F" });
  });

  it("falls back for ids that don't carry the family prefix", () => {
    expect(splitPreprintedIds("0A")).toEqual({ familyId: "0", scopedId: "0A" });
    expect(splitPreprintedIds("0")).toEqual({ familyId: "0", scopedId: "0" });
  });
});

describe("chunkCards", () => {
  it("chunks into fixed-size pages with a remainder page", () => {
    expect(chunkCards([1, 2, 3, 4, 5], 4)).toEqual([[1, 2, 3, 4], [5]]);
    expect(chunkCards([1, 2, 3, 4], 4)).toEqual([[1, 2, 3, 4]]);
    expect(chunkCards([], 4)).toEqual([]);
  });

  it("clamps a non-positive page size to one card per page", () => {
    expect(chunkCards([1, 2, 3], 0)).toEqual([[1], [2], [3]]);
  });
});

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

  it("person cards carry the given name and role; family cards carry neither", () => {
    const cards = buildWishCardsFromGroups(mockGroups);
    expect(cards.find((c) => c.description === "A warm sweater")).toMatchObject({ given_name: "Alice", role: "son" });
    expect(cards.find((c) => c.description === "A gift card")).toMatchObject({ given_name: "Bob", role: "daughter" });
    expect(cards.find((c) => c.kind === "family")).toMatchObject({ given_name: null, role: null });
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

  it("carries printed_at through to the cards (person and family)", () => {
    const cards = buildWishCardsFromGroups(printedGroups);
    expect(cards.find((c) => c.kind === "family")).toMatchObject({ printed_at: "2026-06-01T09:00:00Z" });
    expect(cards.find((c) => c.description === "A warm sweater")).toMatchObject({ printed_at: "2026-06-01T09:00:00Z" });
    expect(cards.find((c) => c.description === "A bicycle")).toMatchObject({ printed_at: null });
  });
});

/* ------------------------------------------------------------------ */
/* Page rendering                                                      */
/* ------------------------------------------------------------------ */

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Default batch print functions — spies, so tests can assert on calls. */
const defaultPrintFns = () => ({
  markPrintedFn: vi.fn(() => Promise.resolve({ printed_count: 0 })),
  unmarkPrintedFn: vi.fn(() => Promise.resolve({ unprinted_count: 0 })),
});

/** Renders the shared page (wired like the purchaser page) inside router +
    query + auth providers (logged out). Returns the render result plus the
    print-function spies for assertion. */
const renderPage = (
  listFn: (wishIds?: number[]) => Promise<WishCardFamily[]>,
  url = "/purchaser/wish-cards",
  printFns: {
    markPrintedFn?: (wishIds: number[]) => Promise<unknown>;
    unmarkPrintedFn?: (wishIds: number[]) => Promise<{ unprinted_count: number }>;
  } = {}
) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, null);
  const spies = defaultPrintFns();
  const view = render(
    <MemoryRouter initialEntries={[url]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <WishCardsPage
              listFn={listFn}
              queryKey={["testWishCards"]}
              backTo="/purchaser/assigned-gifts"
              backLabel="Assigned Gifts"
              markPrintedFn={printFns.markPrintedFn ?? spies.markPrintedFn}
              unmarkPrintedFn={printFns.unmarkPrintedFn ?? spies.unmarkPrintedFn}
              invalidationKeys={["testWishes"]}
            />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
  return { ...view, markPrintedFn: spies.markPrintedFn, unmarkPrintedFn: spies.unmarkPrintedFn, queryClient };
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

  it("renders the pre-printed value overlay instead of the card grid", async () => {
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    const select = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");

    // No self-contained cards — one 8.5×11in overlay page for the four cards
    expect(view.container.querySelectorAll(".wish-cards-grid")).toHaveLength(0);
    expect(view.container.querySelectorAll("article")).toHaveLength(0);
    expect(view.container.querySelectorAll(".preprinted-page")).toHaveLength(1);

    // The values land in the overlay slots: family id, scoped wish id, name,
    // the role's label in the Gender slot, age, and the wish text with the
    // size/color parenthetical. Alice's two wishes and the family wish share
    // values, so counts are asserted where they repeat.
    expect(screen.getAllByText("0-1")).toHaveLength(3);
    expect(screen.getByText("0-2")).toBeInTheDocument();
    expect(screen.getByText("1A")).toBeInTheDocument();
    expect(screen.getByText("1B")).toBeInTheDocument();
    expect(screen.getByText("1X")).toBeInTheDocument();
    expect(screen.getAllByText("Alice")).toHaveLength(2);
    expect(screen.getAllByText("Son")).toHaveLength(2);
    expect(screen.getByText("Daughter")).toBeInTheDocument();
    expect(screen.getAllByText("8")).toHaveLength(2);
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(screen.getByText("A warm sweater (M, Blue)")).toBeInTheDocument();
    expect(screen.getByText("A bicycle (Red)")).toBeInTheDocument();
    // The family card prints FAMILY and has no Gender/Age slots
    expect(screen.getByText("FAMILY")).toBeInTheDocument();
    expect(screen.getByText("F")).toBeInTheDocument();
  });

  it("places each overlay slot at its measured PDF position", async () => {
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    const select = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");

    const slots = [...view.container.querySelectorAll(".preprinted-slot")];
    expect(slots).toHaveLength(4);
    const positions = slots.map((slot) => `${(slot as HTMLElement).style.left},${(slot as HTMLElement).style.top}`);
    // Measured from the pre-printed sheet — top-left is the misaligned one,
    // kept exactly as printed
    expect(positions).toEqual(["39.2pt,30.4pt", "324.8pt,30.4pt", "24.4pt,431pt", "324.8pt,431pt"]);
  });

  it("edits an overlay slot position from the fine-tune panel and remembers it across renders", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    const select = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");

    // Open the fine-tune panel — nine pt inputs (left/top per slot + the
    // shared value-column left), prefilled with the measured positions
    await user.click(screen.getByRole("button", { name: /Fine-tune card positions/ }));
    const inputs = screen.getAllByRole<HTMLInputElement>("spinbutton");
    expect(inputs).toHaveLength(9);
    expect(inputs.map((input) => input.value)).toEqual(["39.2", "30.4", "324.8", "30.4", "24.4", "431", "324.8", "431", "72"]);

    // Move the top-left card 10pt right and 2pt down from its measured spot
    const leftInput = inputs[0] as HTMLInputElement;
    const topInput = inputs[1] as HTMLInputElement;
    await user.clear(leftInput);
    await user.type(leftInput, "49.2");
    await user.clear(topInput);
    await user.type(topInput, "32.4");
    let slots = [...view.container.querySelectorAll(".preprinted-slot")];
    expect((slots[0] as HTMLElement).style.left).toBe("49.2pt");
    expect((slots[0] as HTMLElement).style.top).toBe("32.4pt");
    // The other slots are untouched
    expect((slots[1] as HTMLElement).style.left).toBe("324.8pt");

    // The positions persist in localStorage — a fresh render picks them up
    view.unmount();
    const again = renderPage(() => Promise.resolve(mockGroups));
    const select2 = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select2, "preprinted");
    slots = [...again.container.querySelectorAll(".preprinted-slot")];
    expect((slots[0] as HTMLElement).style.left).toBe("49.2pt");
    expect((slots[0] as HTMLElement).style.top).toBe("32.4pt");

    // …and “Reset to default” (after reopening the panel — its open state
    // is local) restores the measured positions
    await user.click(screen.getByRole("button", { name: /Fine-tune card positions/ }));
    await user.click(screen.getByRole("button", { name: /Reset to default/ }));
    slots = [...again.container.querySelectorAll(".preprinted-slot")];
    expect((slots[0] as HTMLElement).style.left).toBe("39.2pt");
    expect((slots[0] as HTMLElement).style.top).toBe("30.4pt");
    localStorage.clear();
  });

  it("offers the fine-tune panel only for the pre-printed layout", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(mockGroups));

    // Grid layouts don't have a position to fine-tune…
    expect(screen.queryByRole("button", { name: /Fine-tune card positions/ })).toBeNull();

    // …the pre-printed overlay does, collapsed by default
    const select = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");
    const toggle = screen.getByRole("button", { name: /Fine-tune card positions/ });
    expect(toggle).toBeInTheDocument();
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);

    await user.click(toggle);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(9);
    localStorage.clear();
  });

  it("hides the purchase info option for the pre-printed layout", async () => {
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    // Purchase info is offered in the standard layout…
    const purchase = await screen.findByLabelText("Include purchase info");
    expect(purchase).toBeInTheDocument();

    // …and hidden for the pre-printed one (the cards have no such fields)
    const select = screen.getByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");
    expect(view.container.querySelector("#show-purchase")).toBeNull();
    expect(screen.queryByText(/lay it over the pre-printed cards/)).toBeInTheDocument();
  });

  it("flows the pre-printed cards onto a second page past four", async () => {
    const user = userEvent.setup();
    // Five wishes: the first page takes four, the second the remainder
    const fiveWishes: WishCardFamily[] = [
      {
        display_id: "0-4",
        family_wish: null,
        people: [
          person({
            display_id: "0-4-1",
            wishes: [
              wish({ id: 1, display_id: "0-4-1A", description: "W1" }),
              wish({ id: 2, display_id: "0-4-1B", description: "W2" }),
              wish({ id: 3, display_id: "0-4-1X", description: "W3" }),
            ],
          }),
          person({
            display_id: "0-4-2",
            given_name: "Cleo",
            role: "cat",
            wishes: [wish({ id: 4, display_id: "0-4-2A", description: "W4" })],
          }),
        ],
      },
      {
        display_id: "0-5",
        family_wish: null,
        people: [person({ display_id: "0-5-1", wishes: [wish({ id: 5, display_id: "0-5-1A", description: "W5" })] })],
      },
    ];
    const view = renderPage(() => Promise.resolve(fiveWishes));

    const select = await screen.findByRole("combobox", { name: "Print layout" });
    await user.selectOptions(select, "preprinted");

    expect(view.container.querySelectorAll(".preprinted-page")).toHaveLength(2);
    // The fixture wishes carry size/color by default — the parenthetical joins
    expect(screen.getByText("W4 (M, Blue)")).toBeInTheDocument();
    expect(screen.getByText("W5 (M, Blue)")).toBeInTheDocument();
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

/* ------------------------------------------------------------------ */
/* Hide wish details (the surprise-preserving print)                   */
/* ------------------------------------------------------------------ */

describe("WishCardsPage hide wish details", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("shows the wish content by default (option off)", async () => {
    renderPage(() => Promise.resolve(mockGroups));

    await screen.findAllByRole("article");
    expect(screen.getByRole("checkbox", { name: "Hide wish details" })).not.toBeChecked();
    expect(screen.getByText("A warm sweater")).toBeInTheDocument();
    expect(screen.getByText("Size: M")).toBeInTheDocument();
  });

  it("keeps id, name, role and age but drops the wish type word and the wish", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(mockGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Hide wish details" }));

    // The identifying header survives — every card is still there, keyed by id
    expect(screen.getAllByRole("article")).toHaveLength(4);
    expect(screen.getByText("#0-1-1A")).toBeInTheDocument();
    expect(screen.getByText("#0-1-1B")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Son Alice" })).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Daughter Bob" })).toBeInTheDocument();
    // Age stays; the type word is a spoiler and goes
    expect(screen.getAllByText("Age 8")).toHaveLength(2);
    expect(screen.getByText("Age 20")).toBeInTheDocument();
    expect(screen.queryByText(/Practical/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Fun/)).not.toBeInTheDocument();
    // ...and none of the wish content
    expect(screen.queryByText("A warm sweater")).not.toBeInTheDocument();
    expect(screen.queryByText("A bicycle")).not.toBeInTheDocument();
    expect(screen.queryByText("A gift card")).not.toBeInTheDocument();
    expect(screen.queryByText(/Size:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Color:/)).not.toBeInTheDocument();
  });

  it("keeps the wish type word when the option is off", async () => {
    renderPage(() => Promise.resolve(mockGroups));

    await screen.findAllByRole("article");
    expect(screen.getByText("Age 8 · Fun")).toBeInTheDocument();
    expect(screen.getByText("Age 8 · Practical")).toBeInTheDocument();
  });

  it("keeps the family card's id and heading", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(mockGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Hide wish details" }));

    const familyCard = screen.getByRole("heading", { name: "Family Wish" }).closest("article");
    expect(familyCard).toHaveTextContent("#0-1-F");
    expect(familyCard).not.toHaveTextContent("A warm winter for everyone.");
  });

  it("leaves the purchase option independent — blank write-in lines with no wish", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(purchaseGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Include purchase info" }));
    await user.click(await screen.findByRole("checkbox", { name: "Hide wish details" }));

    const sweaterCard = screen.getByText("#0-1-1A").closest("article");
    expect(sweaterCard).not.toHaveTextContent("A warm sweater");
    expect(sweaterCard).toHaveTextContent("Purchased where: Walmart");
    // Every card (2 person + 1 family) still carries its purchase lines
    expect(screen.getAllByText(/Purchased where:/)).toHaveLength(3);
    expect(screen.getAllByText(/Purchaser note:/)).toHaveLength(3);
  });

  it("leaves the pre-printed card's wish slot blank while the other values print", async () => {
    const user = userEvent.setup();
    const view = renderPage(() => Promise.resolve(mockGroups));

    await user.click(await screen.findByRole("checkbox", { name: "Hide wish details" }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Print layout" }), "preprinted");

    // Family id, scoped wish id, name and role still land in their slots
    expect(screen.getAllByText("0-1")).toHaveLength(3);
    expect(screen.getByText("1A")).toBeInTheDocument();
    expect(screen.getAllByText("Alice")).toHaveLength(2);
    expect(screen.getAllByText("Son")).toHaveLength(2);
    // The wish text is gone (the shop's pre-printed "Wish:" line stays blank)
    expect(view.container.textContent).not.toContain("A warm sweater");
    expect(view.container.textContent).not.toContain("A bicycle");
    expect(view.container.textContent).not.toContain("A warm winter for everyone.");
  });

  it("switches the sheet copy to the no-wish-details wording", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(mockGroups));

    expect(screen.queryByText(/no wish details/i)).not.toBeInTheDocument();
    await user.click(await screen.findByRole("checkbox", { name: "Hide wish details" }));
    expect(screen.getByText(/ID and who it's for, no wish details/i)).toBeInTheDocument();
  });
});

/* ------------------------------------------------------------------ */
/* Print tracking (afterprint popup + mark unprinted)                  */
/* ------------------------------------------------------------------ */

describe("WishCardsPage print tracking", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("Print click calls window.print and does not open the popup yet", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const { markPrintedFn } = renderPage(() => Promise.resolve(mockGroups));

    await user.click(await screen.findByRole("button", { name: "🖨️ Print" }));
    expect(printSpy).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(markPrintedFn).not.toHaveBeenCalled();
  });

  it("afterprint opens the confirm popup; confirming marks every wish on the sheet", async () => {
    const user = userEvent.setup();
    const { markPrintedFn } = renderPage(() => Promise.resolve(mockGroups));
    await screen.findAllByRole("article");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    window.dispatchEvent(new Event("afterprint"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Printed these cards?");
    expect(dialog).toHaveTextContent("Mark the 4 cards on this sheet as printed?");

    await user.click(screen.getByRole("button", { name: "Mark printed" }));
    await waitFor(() => expect(markPrintedFn).toHaveBeenCalledWith([99, 1, 2, 3]));
    // The popup closes once the mutation resolves
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("cancelling the popup marks nothing", async () => {
    const user = userEvent.setup();
    const { markPrintedFn } = renderPage(() => Promise.resolve(mockGroups));
    await screen.findAllByRole("article");

    window.dispatchEvent(new Event("afterprint"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(markPrintedFn).not.toHaveBeenCalled();
  });

  it("a second afterprint while the popup is open does not re-trigger it", async () => {
    const { markPrintedFn } = renderPage(() => Promise.resolve(mockGroups));
    await screen.findAllByRole("article");

    window.dispatchEvent(new Event("afterprint"));
    await screen.findByRole("alertdialog");
    window.dispatchEvent(new Event("afterprint"));

    // Still exactly one dialog, and nothing has been marked
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(markPrintedFn).not.toHaveBeenCalled();
  });

  it("does not open the popup on afterprint when the sheet is empty", async () => {
    renderPage(() => Promise.resolve([]));
    await screen.findByText("No wishes to print yet.");

    window.dispatchEvent(new Event("afterprint"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("hides Mark unprinted when no sheet wish is marked", async () => {
    renderPage(() => Promise.resolve(mockGroups));
    await screen.findAllByRole("article");
    expect(screen.queryByText("Mark unprinted (0)")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mark unprinted/ })).not.toBeInTheDocument();
  });

  it("shows Mark unprinted (n) with the marked count, and clears the stamp on confirm", async () => {
    const user = userEvent.setup();
    const { unmarkPrintedFn } = renderPage(() => Promise.resolve(printedGroups));

    const button = await screen.findByRole("button", { name: "Mark unprinted (2)" });
    await user.click(button);

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Mark 2 cards unprinted?");
    expect(dialog).toHaveTextContent("Those cards will no longer be marked as printed.");

    await user.click(screen.getByRole("button", { name: "Mark unprinted" }));
    // The whole sheet's wish ids go to the batch unmark (it clears where set)
    await waitFor(() => expect(unmarkPrintedFn).toHaveBeenCalledWith([99, 1, 2]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("unmark toast reports the server's cleared count, not the sheet's marked count", async () => {
    const user = userEvent.setup();
    // The sheet shows two marked cards, but the server clears only one (the
    // other was unmarked elsewhere in the meantime)
    renderPage(() => Promise.resolve(printedGroups), "/purchaser/wish-cards", {
      unmarkPrintedFn: vi.fn(() => Promise.resolve({ unprinted_count: 1 })),
    });

    await user.click(await screen.findByRole("button", { name: "Mark unprinted (2)" }));
    await user.click(await screen.findByRole("button", { name: "Mark unprinted" }));

    await waitFor(() => expect(screen.getByText("1 card marked unprinted")).toBeInTheDocument());
  });

  it("a failed batch unmark shows an error toast and keeps the dialog open to retry", async () => {
    const user = userEvent.setup();
    renderPage(() => Promise.resolve(printedGroups), "/purchaser/wish-cards", {
      unmarkPrintedFn: vi.fn(() => Promise.reject(new Error("Network down"))),
    });

    await user.click(await screen.findByRole("button", { name: "Mark unprinted (2)" }));
    await user.click(await screen.findByRole("button", { name: "Mark unprinted" }));

    await waitFor(() => expect(screen.getByText("Network down")).toBeInTheDocument());
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
