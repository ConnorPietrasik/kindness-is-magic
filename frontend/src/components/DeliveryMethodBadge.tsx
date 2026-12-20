import { deliveryMethodLabel } from "../lib/utils";
import type { DeliveryMethod } from "../types";

/** No good/bad connotation — hues only distinguish the three handoff methods. */
const deliveryMethodColors: Record<DeliveryMethod, string> = {
  pickup: "bg-blue-100 text-blue-700",
  delivery: "bg-violet-100 text-violet-700",
  other: "bg-gray-100 text-gray-600",
};

export function DeliveryMethodBadge({ method }: { method: DeliveryMethod }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${deliveryMethodColors[method]}`}>{deliveryMethodLabel(method)}</span>;
}
