/** Default form shapes — empty / initial state objects for every entity type. Centralised so pages don't drift apart. */

import type { DeliveryMethod, DeliveryTime } from "../types/domain";

/** Empty create-mode shape for the person form. `family_id` is deliberately absent:
 *  PersonForm models "no family chosen" as `""` in its own state, and a second `0`
 *  sentinel here would just be normalized away. */
export const defaultPersonForm = {
  given_name: "",
  role: "",
  wish_description: "",
  wish_size: "",
  wish_color: "",
  fun_wish_description: "",
  note: "",
} as const;

export const defaultFamilyForm: FamilyFormState = {
  family_name: "",
  family_wish: "",
  contact_name: "",
  bio: null,
  address: "",
  phone_number: "",
  referrer_notes: null,
  delivery_method: null,
  delivery_date: null,
  delivery_time: null,
  handed_off_at: null,
};

/** Shape of the form state used by FamilyForm.
 *
 * Nullable fields mirror FamilyDetail (null from server, "" from defaults).
 * The form renders them as `field || ""` for controlled inputs.
 */
export interface FamilyFormState {
  id?: number;
  family_name: string;
  family_wish: string;
  contact_name: string;
  bio: string | null;
  address: string;
  phone_number: string;
  referrer_notes: string | null;
  // Admin-only cash-only lock ("already shopping")
  cash_only?: boolean;
  // Admin-only handoff method; "" from the select, null when unset
  delivery_method?: DeliveryMethod | "" | null;
  // Admin-only delivery schedule; "" from the date/time controls, null when unset
  delivery_date?: string | "" | null;
  delivery_time?: DeliveryTime | "" | null;
  // Admin-only hand-off timestamp; "" from the picker, null when unset
  handed_off_at?: string | "" | null;
  // Admin-only fields (present when initial data includes them)
  referrer_id?: number | null;
  delivery_user_id?: number | null;
  deleted_at?: string | null;
}

export const defaultReferrerForm = {
  name: "",
  family_limit: 1,
  phone_number: "",
  pickup_window: null,
} as const;
