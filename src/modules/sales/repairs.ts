/**
 * Repair job rules. Pure module (used by the repair pages, the POS and tests).
 * See docs/04-business-flows.md §13.
 */
import { lineTax } from "./pricing";

export type RepairStatusValue =
  | "RECEIVED"
  | "QUOTED"
  | "IN_PROGRESS"
  | "WAITING_PARTS"
  | "SENT_OUT"
  | "READY"
  | "COLLECTED"
  | "CANCELLED";

export const REPAIR_STATUS_LABELS: Record<RepairStatusValue, string> = {
  RECEIVED: "Checking",
  QUOTED: "Waiting for customer",
  IN_PROGRESS: "Repairing",
  WAITING_PARTS: "Waiting for parts",
  SENT_OUT: "At outside repairer",
  READY: "Ready for pickup",
  COLLECTED: "Collected",
  CANCELLED: "Cancelled",
};

/** Statuses of jobs still in the shop (not collected / cancelled) */
export const REPAIR_ACTIVE: readonly RepairStatusValue[] = ["RECEIVED", "QUOTED", "IN_PROGRESS", "WAITING_PARTS", "SENT_OUT", "READY"];

/** Allowed status changes (COLLECTED only through the POS or "return without charge"; CANCELLED via cancel). */
export const REPAIR_TRANSITIONS: Record<RepairStatusValue, readonly RepairStatusValue[]> = {
  RECEIVED: ["QUOTED", "IN_PROGRESS", "WAITING_PARTS", "SENT_OUT", "READY"],
  QUOTED: ["IN_PROGRESS", "WAITING_PARTS", "SENT_OUT", "READY"],
  IN_PROGRESS: ["WAITING_PARTS", "SENT_OUT", "READY", "QUOTED"],
  WAITING_PARTS: ["IN_PROGRESS", "SENT_OUT", "READY"],
  SENT_OUT: ["IN_PROGRESS", "READY"],
  READY: ["IN_PROGRESS"],
  COLLECTED: [],
  CANCELLED: [],
};

export function canMoveRepair(from: RepairStatusValue, to: RepairStatusValue): boolean {
  return REPAIR_TRANSITIONS[from].includes(to);
}

/** Device condition checked at intake, printed on the repair ticket (protects the shop from "it was fine before"). */
export const REPAIR_CONDITION_CHECKS = [
  { key: "powersOn", label: "Powers on" },
  { key: "screenCracked", label: "Screen cracked" },
  { key: "backCracked", label: "Back glass cracked" },
  { key: "dentsScratches", label: "Dents / scratches on the frame" },
  { key: "waterDamage", label: "Signs of water damage" },
  { key: "biometricsOk", label: "Face ID / Touch ID works" },
  { key: "camerasOk", label: "Cameras work" },
] as const;

export type RepairConditionKey = (typeof REPAIR_CONDITION_CHECKS)[number]["key"];
export const REPAIR_CONDITION_VALUES = ["YES", "NO", "NA"] as const;
export type RepairConditionValue = (typeof REPAIR_CONDITION_VALUES)[number];
export const REPAIR_CONDITION_VALUE_LABELS: Record<RepairConditionValue, string> = { YES: "Yes", NO: "No", NA: "Can't test" };
export type RepairCondition = Partial<Record<RepairConditionKey, RepairConditionValue>>;

/** Reads the stored condition JSON safely (unknown keys / values are dropped). */
export function readRepairCondition(raw: unknown): RepairCondition {
  const out: RepairCondition = {};
  if (!raw || typeof raw !== "object") return out;
  for (const check of REPAIR_CONDITION_CHECKS) {
    const v = (raw as Record<string, unknown>)[check.key];
    if (typeof v === "string" && (REPAIR_CONDITION_VALUES as readonly string[]).includes(v)) out[check.key] = v as RepairConditionValue;
  }
  return out;
}

export const REPAIR_LINE_KIND_LABELS = {
  LABOUR: "Labour / service",
  PART_STOCK: "Part from stock",
  PART_OTHER: "Part bought for this job",
} as const;
export type RepairLineKindValue = keyof typeof REPAIR_LINE_KIND_LABELS;

/** Printed on the repair ticket when the shop has not written its own terms (Settings → Repairs). */
export const DEFAULT_REPAIR_TERMS = [
  "Please back up your data. We are not responsible for loss of data.",
  "Devices with water damage or prior repairs may develop other faults during repair.",
  "The warranty covers the replaced part and our workmanship only — not drops, cracks or water damage.",
  "An inspection fee may apply if you decide not to repair.",
  "Devices not collected within 90 days of notice may be disposed of to recover costs.",
].join("\n");

/** Days since a date (for "waiting for pickup 12 days"). */
export function daysSince(date: Date | string, now: Date = new Date()): number {
  const ms = now.getTime() - new Date(date).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

export type RepairLineValue = { quantity: number; priceCents: number; costCents: number };

export type RepairTotals = {
  /** Sum of the charges (the price of the POS line) */
  chargeCents: number;
  /** What the customer pays (= charge when prices include tax; charge + tax when tax is added on top) */
  payCents: number;
  /** Tax in what the customer pays (0 for an outlet without GST) */
  taxCents: number;
  /** Our cost: parts + outside repairer */
  costCents: number;
  /** Gross profit excl. tax (same rule as the reports) */
  profitCents: number;
};

/**
 * What the customer pays, what it costs us (parts + outside repairer) and the gross profit without tax.
 * `tax` = the outlet's tax (`getOutletTax`); default none.
 */
export function repairTotals(
  lines: RepairLineValue[],
  vendorCostCents: number,
  tax: { taxRateBps: number; taxInclusive: boolean } = { taxRateBps: 0, taxInclusive: true },
): RepairTotals {
  const chargeCents = lines.reduce((s, l) => s + l.priceCents * l.quantity, 0);
  const costCents = lines.reduce((s, l) => s + l.costCents * l.quantity, 0) + vendorCostCents;
  const taxCents = lineTax(chargeCents, tax.taxRateBps, tax.taxInclusive);
  const payCents = tax.taxInclusive ? chargeCents : chargeCents + taxCents;
  return { chargeCents, payCents, taxCents, costCents, profitCents: payCents - taxCents - costCents };
}

/** WhatsApp text for the customer (quote / ready). */
export function repairMessage(
  kind: "quote" | "ready",
  job: { number: string; device: string; chargeCents: number; outcome?: "REPAIRED" | "NOT_REPAIRED" | null },
  shop: { name: string; outlet: string },
  money: (cents: number) => string,
): string {
  if (kind === "quote") {
    return `Hi, this is ${shop.name} (${shop.outlet}). Repair ${job.number} for your ${job.device}: the quote is ${money(job.chargeCents)}. Please reply to let us know if we should go ahead. Thank you!`;
  }
  const done =
    job.outcome === "NOT_REPAIRED"
      ? `we could not repair your ${job.device}, please collect it`
      : `your ${job.device} is repaired and ready for collection`;
  const pay = job.chargeCents > 0 ? ` Amount: ${money(job.chargeCents)}.` : "";
  return `Hi, this is ${shop.name} (${shop.outlet}). Repair ${job.number}: ${done}.${pay} Please bring your repair ticket. Thank you!`;
}

/** The sale line text: "Repair RJ-2026-00001 · iPhone 13 — Screen replacement · 90-day warranty" */
export function repairLineDescription(job: {
  number: string;
  device: string;
  outcome: "REPAIRED" | "NOT_REPAIRED" | null;
  warrantyDays: number | null;
  lines: { description: string }[];
}): string {
  const work = job.lines.map((l) => l.description).join(", ");
  const warranty = job.outcome === "REPAIRED" && job.warrantyDays ? ` · ${job.warrantyDays}-day warranty` : "";
  const text = `Repair ${job.number} · ${job.device}${work ? ` — ${work}` : ""}${job.outcome === "NOT_REPAIRED" ? " (not repaired)" : ""}${warranty}`;
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}
