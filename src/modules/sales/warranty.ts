/**
 * Warranty on what is sold — pure rules (safe in client components). See docs/04-business-flows.md §23.
 * The shop sets default days per condition (Settings → Business) and a product can have its own; the days and the
 * last day are copied onto the sale line when it is sold, so later changes do not change an issued receipt.
 */
import { addDays, startOfDay } from "@/lib/time";

export type WarrantyDefaults = {
  warrantyNewDays: number;
  warrantyUsedDays: number;
  warrantyRefurbishedDays: number;
  /** Quantity items (accessories) */
  warrantyAccessoryDays: number;
};

export const DEFAULT_WARRANTY: WarrantyDefaults = {
  warrantyNewDays: 365,
  warrantyUsedDays: 30,
  warrantyRefurbishedDays: 90,
  warrantyAccessoryDays: 0,
};

/** Warranty days for a product sold now; null = no warranty (services and repairs have their own). */
export function warrantyDaysFor(
  product: { type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE" | string; warrantyDays: number | null; isSystem?: boolean },
  condition: "NEW" | "USED" | "REFURBISHED" | string,
  defaults: WarrantyDefaults,
): number | null {
  if (product.type === "SERVICE" || product.isSystem) return null;
  const days =
    product.warrantyDays ??
    (product.type === "NON_SERIALIZED"
      ? defaults.warrantyAccessoryDays
      : condition === "USED"
        ? defaults.warrantyUsedDays
        : condition === "REFURBISHED"
          ? defaults.warrantyRefurbishedDays
          : defaults.warrantyNewDays);
  return days > 0 ? days : null;
}

/** The last day of the warranty (start of that day): sold 2 Dec with 30 days → 1 Jan. */
export function warrantyUntil(soldAt: Date, days: number): Date {
  return addDays(startOfDay(soldAt), days);
}

export type WarrantyState = { state: "NONE" | "ACTIVE" | "EXPIRED"; daysLeft: number; daysAgo: number };

/** In warranty until the end of its last day. daysLeft 0 = today is the last day. */
export function warrantyState(until: Date | string | null, now: Date = new Date()): WarrantyState {
  if (!until) return { state: "NONE", daysLeft: 0, daysAgo: 0 };
  const last = new Date(until).getTime();
  const today = startOfDay(now).getTime();
  const diff = Math.round((last - today) / 86400000);
  if (diff >= 0) return { state: "ACTIVE", daysLeft: diff, daysAgo: 0 };
  return { state: "EXPIRED", daysLeft: 0, daysAgo: -diff };
}

/** "In warranty · 12 days left" / "Last day of warranty" / "Warranty ended 3 days ago" / "No warranty" */
export function warrantyText(state: WarrantyState): string {
  if (state.state === "NONE") return "No warranty";
  if (state.state === "EXPIRED") return `Warranty ended ${state.daysAgo} day${state.daysAgo === 1 ? "" : "s"} ago`;
  if (state.daysLeft === 0) return "Last day of warranty";
  return `In warranty · ${state.daysLeft} day${state.daysLeft === 1 ? "" : "s"} left`;
}
