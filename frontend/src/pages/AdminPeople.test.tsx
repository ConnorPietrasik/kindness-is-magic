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
import type { FamilyDetail, FamilyDropdownItem, PersonDetail, PersonListResponse, WishSummary } from "../types";
import AdminPeople from "./AdminPeople";

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function makeWish(overrides: Partial<WishSummary>): WishSummary {
  return {
    id: 0,
    display_id: null,
    type: "practical",
    description: "A wish",
    size: null,
    color: null,
    assigned_to_id: null,
    purchased_at: null,
    purchased_where: null,
    received_at: null,
    purchaser_note: null,
    printed_at: null,
    ...overrides,
  };
}

function makePerson(overrides: Partial<PersonDetail>): PersonDetail {
  return {
    id: 0,
    family_id: 5,
    display_id: null,
    given_name: "Someone",
    role: "son",
    age: 0,
    note: null,
    created_at: "2025-01-01T00:00:00Z",
    deleted_at: null,
    wishes: [],
    ...overrides,
  };
}

const mockAdult = makePerson({
  id: 1,
  display_id: "P-1",
  given_name: "Alice",
  age: 30,
  wishes: [makeWish({ id: 10, type: "adult", description: "Bike", size: "L" })],
});

const mockChild = makePerson({
  id: 2,
  display_id: "P-2",
  given_name: "Bob",
  age: 8,
  wishes: [
    makeWish({ id: 11, type: "practical", description: "Sweater", size: "S" }),
    makeWish({ id: 12, type: "fun", description: "LEGO" }),
  ],
});

const mockDeletedPerson = makePerson({
  id: 4,
  display_id: "P-4",
  given_name: "Gone G",
  age: 40,
  deleted_at: "2025-02-02T00:00:00Z",
});

const mockListResponse: PersonListResponse = { people: [mockAdult, mockChild], total: 2, page: 1, page_size: 20, total_pages: 1 };
const mockDeletedResponse: PersonListResponse = { people: [mockDeletedPerson], total: 1, page: 1, page_size: 20, total_pages: 1 };

const mockFamily: FamilyDropdownItem = { id: 5, family_name: "The Johnsons" };
const mockFamilyDetail: FamilyDetail = {
  id: 5,
  referrer_id: null,
  referrer_name: null,
  delivery_user_id: null,
  delivery_user_name: null,
  display_id: "F-101",
  family_name: "The Johnsons",
  bio: null,
  address: "123 Main St",
  phone_number: "",
  family_wish: "",
  contact_name: "",
  deleted_at: null,
  person_count: 2,
  verification_status: "verified",
  wish_approval_status: "entering_wishes",
  wish_review_requested_at: null,
  wish_rejection_reason: null,
  referrer_notes: null,
  contact_email: null,
  claim_status: null,
  claim_commitment_type: null,
  claim_donor_name: null,
  claim_id: null,
};

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrap = (ui: React.ReactElement) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={["/admin/people"]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>{ui}</AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function mockListApis() {
  vi.spyOn(api, "adminListPeople").mockResolvedValue(mockListResponse);
  vi.spyOn(api, "adminListDeletedPeople").mockResolvedValue(mockDeletedResponse);
  vi.spyOn(api, "adminGetFamiliesDropdown").mockResolvedValue([mockFamily]);
}

/** Builds the error shape the restore-person endpoint returns when the family is deleted. */
function makeFamilyDeletedError() {
  const error = new Error("400 Bad Request") as Error & { response?: { data?: { detail?: string } } };
  error.response = { data: { detail: "The person's family has already been deleted — restore the family first." } };
  return error;
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("AdminPeople", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("renders loading state initially", () => {
    vi.spyOn(api, "adminListPeople").mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, "adminGetFamiliesDropdown").mockResolvedValue([]);

    wrap(<AdminPeople />);
    expect(document.querySelector("svg.animate-spin")).toBeInTheDocument();
  });

  it("renders people with wish cells and family links", async () => {
    mockListApis();

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByText("Bob")).toBeInTheDocument();
    // Adult single wish renders with size
    expect(screen.getByText("Bike (L)")).toBeInTheDocument();
    // Child gets separate practical + fun wish cells
    expect(screen.getByText("Sweater (S)")).toBeInTheDocument();
    expect(screen.getByText("LEGO")).toBeInTheDocument();
    // Family link on each row (role query ignores the filter dropdown option)
    expect(screen.getAllByRole("link", { name: "The Johnsons" })).toHaveLength(2);
  });

  it("shows empty state when no people", async () => {
    vi.spyOn(api, "adminListPeople").mockResolvedValue({ people: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    vi.spyOn(api, "adminGetFamiliesDropdown").mockResolvedValue([]);

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("No people yet.")).toBeInTheDocument();
    });
  });

  it("family filter refetches with the selected family", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const familySelect = screen.getByText("All families").closest("select");
    expect(familySelect).not.toBeNull();
    await user.selectOptions(familySelect!, "5");

    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ family_id: 5 }));
    });
  });

  it("age header cycles sort asc/desc", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Age/ }));

    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "age" }));
    });

    await user.click(screen.getByRole("button", { name: /Age/ }));

    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-age" }));
    });
  });

  it("newest first toggle sends sort=-created_at and clears it when toggled off", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const toggle = screen.getByRole("button", { name: "Newest first" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    // The sort change swaps the query key, so the page's spinner gate unmounts
    // and remounts the filter bar — re-query the button after each toggle.
    await user.click(toggle);
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });
    expect(await screen.findByRole("button", { name: "Newest first" })).toHaveAttribute("aria-pressed", "true");

    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      const lastCall = vi.mocked(api.adminListPeople).mock.lastCall?.[0];
      expect(lastCall?.sort).toBeUndefined();
    });
  });

  it("newest first and the age column sort are mutually exclusive", async () => {
    const user = userEvent.setup();
    mockListApis();

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    // Newest first is on — the column sort takes over. Each toggle swaps the
    // query key and remounts the filter bar, so re-query (findByRole) before
    // every dependent click.
    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });

    await user.click(await screen.findByRole("button", { name: /Age/ }));
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "age" }));
    });

    // Column sort is on — newest first takes over
    await user.click(await screen.findByRole("button", { name: "Newest first" }));
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "-created_at" }));
    });
  });

  it("delete flow confirms and calls API", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminDeletePerson").mockResolvedValue(undefined);

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const triggers = screen.getAllByRole("button", { name: "More actions" });
    await user.click(triggers[0]!);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.getByText(/Delete person/)).toBeInTheDocument();
    });
    expect(api.adminDeletePerson).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, delete" }));

    await waitFor(() => {
      expect(api.adminDeletePerson).toHaveBeenCalledWith(1, expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByText("Person deleted")).toBeInTheDocument();
    });
  });

  it("restore person succeeds and shows toast", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminRestorePerson").mockResolvedValue(makePerson({ ...mockDeletedPerson, deleted_at: null }));

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Deleted" }));

    await waitFor(() => {
      expect(api.adminListDeletedPeople).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByText("Gone G")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(screen.getByText(/Restore person/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Yes, restore" }));

    await waitFor(() => {
      expect(api.adminRestorePerson).toHaveBeenCalledWith(4);
    });
    await waitFor(() => {
      expect(screen.getByText("Person restored")).toBeInTheDocument();
    });
  });

  it("restore person with deleted family offers to restore the whole family", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminRestorePerson").mockRejectedValue(makeFamilyDeletedError());
    vi.spyOn(api, "adminRestoreFamily").mockResolvedValue(mockFamilyDetail);

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Deleted" }));

    await waitFor(() => {
      expect(screen.getByText("Gone G")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => {
      expect(screen.getByText(/Restore person/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Yes, restore" }));

    // The person restore fails because the family is deleted → family restore dialog appears
    await waitFor(() => {
      expect(screen.getByText(/Family is deleted/)).toBeInTheDocument();
    });
    expect(screen.queryByText("Person restored")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes, restore family" }));

    await waitFor(() => {
      expect(api.adminRestoreFamily).toHaveBeenCalledWith(5);
    });
    await waitFor(() => {
      expect(screen.getByText("Family restored")).toBeInTheDocument();
    });
  });

  it("create child person builds practical + fun wishes", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminCreatePerson").mockImplementation(
      // `wishes` (WishCreate[]) is overridden — the resolved PersonDetail only needs a valid shape
      (data: Parameters<typeof api.adminCreatePerson>[0]) => Promise.resolve(makePerson({ ...mockChild, ...data, wishes: [], id: 9 }))
    );

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "+ Add person" }));

    await waitFor(() => {
      expect(screen.getByText("Add Person")).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText("Family") as HTMLSelectElement, "5");
    await user.selectOptions(screen.getByLabelText("Role") as HTMLSelectElement, "daughter");
    await user.type(screen.getByLabelText("Given Name"), "Carol");
    await user.type(screen.getByLabelText("Age"), "10");

    // Child (age < 18): separate practical + fun wish fields.
    // Size and color are required even when not applicable — "0" normalizes to null.
    await user.type(screen.getByLabelText("Practical Wish"), "Jumper");
    await user.type(screen.getByLabelText("Size (if clothing requested)"), "0");
    await user.type(screen.getByLabelText("Color"), "0");
    await user.type(screen.getByLabelText("Fun Wish"), "Board game");

    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(api.adminCreatePerson).toHaveBeenCalledWith(
        {
          given_name: "Carol",
          role: "daughter",
          age: 10,
          note: null,
          wishes: [
            { type: "practical", description: "Jumper", size: null, color: null },
            { type: "fun", description: "Board game", size: null, color: null },
          ],
          family_id: 5,
        },
        expect.anything()
      );
    });
    await waitFor(() => {
      expect(screen.getByText("Person created")).toBeInTheDocument();
    });
  });

  it("create adult person builds a single adult wish", async () => {
    const user = userEvent.setup();
    mockListApis();
    vi.spyOn(api, "adminCreatePerson").mockImplementation((data: Parameters<typeof api.adminCreatePerson>[0]) =>
      Promise.resolve(makePerson({ ...mockAdult, ...data, wishes: [], id: 10 }))
    );

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "+ Add person" }));

    await waitFor(() => {
      expect(screen.getByText("Add Person")).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText("Family") as HTMLSelectElement, "5");
    await user.selectOptions(screen.getByLabelText("Role") as HTMLSelectElement, "son");
    await user.type(screen.getByLabelText("Given Name"), "Dan");
    await user.type(screen.getByLabelText("Age"), "25");

    // Adult (age >= 18): single wish field + size + color
    await user.type(screen.getByLabelText("Wish"), "Coffee");
    await user.type(screen.getByLabelText("Size (if clothing requested)"), "M");
    await user.type(screen.getByLabelText("Color"), "0");

    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(api.adminCreatePerson).toHaveBeenCalledWith(
        {
          given_name: "Dan",
          role: "son",
          age: 25,
          note: null,
          wishes: [{ type: "adult", description: "Coffee", size: "M", color: null }],
          family_id: 5,
        },
        expect.anything()
      );
    });
  });
});

/* ------------------------------------------------------------------ */
/* Persisted view state                                                */
/* ------------------------------------------------------------------ */

describe("AdminPeople — persisted view state", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("drops a stale family filter once the dropdown loads (soft-deleted family)", async () => {
    mockListApis();
    // Family 5 is the only dropdown option — 999 is gone (soft-deleted)
    localStorage.setItem("kim:listView:adminPeople:filters", JSON.stringify({ familyId: 999 }));

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    // The stale ID is no longer sent and the select shows no phantom selection
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ family_id: undefined }));
    });
    expect(screen.getByLabelText("Family filter")).toHaveValue("");
  });

  it("keeps a valid saved family filter", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminPeople:filters", JSON.stringify({ familyId: 5 }));

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Family filter")).toHaveValue("5");
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ family_id: 5 }));
    });
  });

  it("drops invalid stored numeric filters (a negative/NaN value would 422 the request)", async () => {
    mockListApis();
    localStorage.setItem("kim:listView:adminPeople:filters", JSON.stringify({ minAge: "-3", maxAge: "abc" }));

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ min_age: undefined, max_age: undefined }));
    });
    // type="number" inputs resolve to null when empty (jest-dom)
    expect(screen.getByLabelText("Minimum age")).toHaveValue(null);
    expect(screen.getByLabelText("Maximum age")).toHaveValue(null);
  });

  it("keeps a saved family filter when the dropdown fetch fails (an error is not evidence the family is gone)", async () => {
    mockListApis();
    vi.mocked(api.adminGetFamiliesDropdown).mockRejectedValue(new Error("boom"));
    localStorage.setItem("kim:listView:adminPeople:filters", JSON.stringify({ familyId: 5 }));

    wrap(<AdminPeople />);

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    // The saved filter survives the failed dropdown load
    await waitFor(() => {
      expect(api.adminListPeople).toHaveBeenLastCalledWith(expect.objectContaining({ family_id: 5 }));
    });
  });

  it("does not send a live-typed negative min age (a negative/NaN value would 422 the request)", async () => {
    const user = userEvent.setup();
    // Auto-advance time so the 1000ms debounce fires quickly
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      mockListApis();
      const listSpy = vi.mocked(api.adminListPeople).mockResolvedValue(mockListResponse);

      wrap(<AdminPeople />);
      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });

      const minInput = screen.getByLabelText("Minimum age");
      // "-3" is typeable into the number input (min only constrains the
      // stepper) — the old code would have sent min_age=-3 and 422'd.
      await user.type(minInput, "-3");
      // …then a valid value so a debounced refetch actually fires (an
      // unchanged query key wouldn't re-invoke the API).
      await user.clear(minInput);
      await user.type(minInput, "4");

      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ min_age: 4 }));
      });
      // No call ever carried a negative (or otherwise invalid) min age
      for (const call of listSpy.mock.calls) {
        const minAge = call[0]?.min_age;
        if (minAge !== undefined) expect(minAge).toBeGreaterThanOrEqual(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("cycles ID column sort display_id asc → desc → cleared on header click", async () => {
    const user = userEvent.setup();
    mockListApis();
    wrap(<AdminPeople />);
    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });
    const idButton = () => screen.getByRole("button", { name: /Sort by ID/ });
    const lastSort = () => {
      const calls = (api.adminListPeople as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0]?.sort;
    };
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBe("display_id"));
    expect(idButton()).toHaveTextContent("↑");
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBe("-display_id"));
    expect(idButton()).toHaveTextContent("↓");
    await user.click(idButton());
    await waitFor(() => expect(lastSort()).toBeUndefined());
    expect(idButton()).toHaveTextContent("⇅");
  });

  it("sends display_id while the ID filter has a value and drops it once cleared", async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const lastParams = () => {
      const calls = (api.adminListPeople as ReturnType<typeof vi.spyOn>).mock.calls;
      return calls[calls.length - 1]?.[0];
    };
    try {
      mockListApis();
      wrap(<AdminPeople />);
      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeInTheDocument();
      });
      await user.type(screen.getByLabelText("Filter by ID"), "2-1-1");
      await waitFor(() => expect(lastParams()?.display_id).toBe("2-1-1"));
      await user.clear(await screen.findByLabelText("Filter by ID"));
      await waitFor(() => expect(lastParams()?.display_id).toBeUndefined());
    } finally {
      vi.useRealTimers();
    }
  });
});
