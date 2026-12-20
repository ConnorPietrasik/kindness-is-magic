/** useDeliveryUsers — fetch all users who can be assigned as a delivery person and expose them as a lookup map. */

import { useUsersDropdown } from "./useDropdowns";

export function useDeliveryUsers(): {
  /** Map of delivery user id → display name (or email as fallback) */
  deliveryUserMap: Record<number, string>;
  /** True while the delivery users list is still loading */
  deliveryUsersLoading: boolean;
} {
  const { userMap, usersLoading } = useUsersDropdown("admin,referrer,purchaser,delivery");
  return { deliveryUserMap: userMap, deliveryUsersLoading: usersLoading };
}
