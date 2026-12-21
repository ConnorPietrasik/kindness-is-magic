/** List-view filter options shared between views. */

/** One option in a list-view filter select. */
export interface FilterSelectOption<T extends string = string> {
  value: T;
  label: string;
}

/**
 * Purchased-status filter options for wish lists, shared by the admin wishes
 * list and the assigned-gifts view. The first entry is the default — the one
 * FilterSelect renders neutral — and matches the default of both views' persisted state.
 */
export const PURCHASED_FILTERS: FilterSelectOption[] = [
  { value: "all", label: "All statuses" },
  { value: "true", label: "Purchased" },
  { value: "false", label: "Unpurchased" },
];

/** Wishcard print-status filter options, shared by the admin wishes list and the assigned-gifts view; first entry is the default, as above. */
export const PRINTED_FILTERS: FilterSelectOption[] = [
  { value: "all", label: "All" },
  { value: "true", label: "Printed" },
  { value: "false", label: "Not printed" },
];

/** Received-status filter options, shared by the admin wishes list and the assigned-gifts view; first entry is the default, as above. */
export const RECEIVED_FILTERS: FilterSelectOption[] = [
  { value: "all", label: "All" },
  { value: "true", label: "Received" },
  { value: "false", label: "Not received" },
];

/** Wish-type filter options shared by the same views; first entry is the default, as above. */
export const WISH_TYPE_FILTERS: FilterSelectOption[] = [
  { value: "", label: "All types" },
  { value: "adult", label: "Adult" },
  { value: "practical", label: "Practical" },
  { value: "fun", label: "Fun" },
  { value: "family", label: "Family" },
];
