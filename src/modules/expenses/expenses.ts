/**
 * Shop expenses — pure rules and labels (safe in client components). See docs/04-business-flows.md §19.
 */

/** Categories every shop starts with (Expenses → Categories: rename, add, hide) */
export const DEFAULT_EXPENSE_CATEGORIES = [
  "Delivery / Lalamove",
  "Stationery & supplies",
  "Food & drinks",
  "Transport",
  "Repairs & maintenance",
  "Cleaning",
  "Utilities & phone",
  "Other",
] as const;

/** Older cash-drawer expenses are moved into these categories */
export const CASH_CATEGORY_TO_EXPENSE: Record<string, string> = {
  DELIVERY: "Delivery / Lalamove",
  EXPENSE: "Other",
};

/** Receipt photos: at most this many per expense, each at most this size (the phone resizes them first) */
export const MAX_RECEIPTS_PER_EXPENSE = 5;
export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;
/** Longest side of a photo after resizing on the phone */
export const RECEIPT_MAX_SIDE = 1600;

export type ReceiptImageType = "image/jpeg" | "image/png" | "image/webp";

/** What kind of image the bytes are (by their first bytes, not by what the browser says); null = not a photo we keep. */
export function detectImageType(bytes: Uint8Array): ReceiptImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF" &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/** "Delivery / Lalamove" and "delivery /  lalamove" are the same category */
export function categoryKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
