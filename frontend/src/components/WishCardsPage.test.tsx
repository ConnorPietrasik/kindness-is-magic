import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
