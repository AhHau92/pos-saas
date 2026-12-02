import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import type { OutletFilter } from "@/lib/outlet-filter";
import { buildXlsx } from "@/lib/xlsx";
import { formatDateTime } from "@/lib/time";
import { outletCompany, type IntercompanyParty } from "./intercompany.service";

export type IntercompanyStatus = {
  /** The two outlets belong to different companies */
  between: boolean;
  seller: string;
  buyer: string;
  sellerGstRegistered: boolean;
  /** Can be issued now (finished transfer, none issued yet) */
  canIssue: boolean;
  /** Why it cannot be issued yet */
  waiting: string | null;
  /** The last GST choice (remembered for the next one) */
  lastAddGst: boolean;
  invoices: { id: string; number: string; totalCents: number; addGst: boolean; createdAt: string; voided: boolean }[];
};

/** For the transfer page: is an inter-company invoice needed, and which ones exist. */
export async function getIntercompanyStatus(db: TenantTx, transferId: string): Promise<IntercompanyStatus> {
  const transfer = await db.stockTransfer.findUnique({ where: { id: transferId }, include: { intercompanyInvoices: { orderBy: { createdAt: "asc" } } } });
  if (!transfer) throw new NotFoundError("Transfer not found");
  const [seller, buyer, last] = await Promise.all([
    outletCompany(db, transfer.fromOutletId),
    outletCompany(db, transfer.toOutletId),
    db.intercompanyInvoice.findFirst({ where: { voidedAt: null }, orderBy: { createdAt: "desc" }, select: { addGst: true } }),
  ]);
  const between = seller.key !== buyer.key;
  const finished = transfer.status === "RECEIVED" || transfer.status === "CLOSED";
  const live = transfer.intercompanyInvoices.some((i) => !i.voidedAt);
  return {
    between,
    seller: seller.party.name,
    buyer: buyer.party.name,
    sellerGstRegistered: seller.gstRegistered,
    canIssue: between && finished && !live,
    waiting: !between || live ? null : finished ? null : "after the transfer is received (and anything missing settled)",
    lastAddGst: seller.gstRegistered && (last?.addGst ?? false),
    invoices: transfer.intercompanyInvoices.map((i) => ({
      id: i.id,
      number: i.number,
      totalCents: i.totalCents,
      addGst: i.addGst,
      createdAt: i.createdAt.toISOString(),
      voided: i.voidedAt !== null,
    })),
  };
}

export type IntercompanyInvoiceDocument = {
  id: string;
  number: string;
  transferId: string;
  transferNumber: string;
  fromOutletId: string;
  toOutletId: string;
  seller: IntercompanyParty;
  buyer: IntercompanyParty;
  addGst: boolean;
  taxRateBps: number;
  taxName: string;
  currency: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  createdAt: string;
  createdBy: string;
  voidedAt: string | null;
  voidReason: string | null;
  lines: { description: string; sku: string; imeis: string[]; quantity: number; unitCostCents: number; amountCents: number }[];
};

export async function getIntercompanyInvoice(db: TenantTx, id: string): Promise<IntercompanyInvoiceDocument> {
  const i = await db.intercompanyInvoice.findUnique({
    where: { id },
    include: { transfer: { select: { id: true, number: true, fromOutletId: true, toOutletId: true } }, createdBy: { select: { name: true } }, lines: true },
  });
  if (!i) throw new NotFoundError("Invoice not found");
  return {
    id: i.id,
    number: i.number,
    transferId: i.transfer.id,
    transferNumber: i.transfer.number,
    fromOutletId: i.transfer.fromOutletId,
    toOutletId: i.transfer.toOutletId,
    seller: i.seller as IntercompanyParty,
    buyer: i.buyer as IntercompanyParty,
    addGst: i.addGst,
    taxRateBps: i.taxRateBps,
    taxName: i.taxName,
    currency: i.currency,
    subtotalCents: i.subtotalCents,
    taxCents: i.taxCents,
    totalCents: i.totalCents,
    createdAt: i.createdAt.toISOString(),
    createdBy: i.createdBy.name,
    voidedAt: i.voidedAt?.toISOString() ?? null,
    voidReason: i.voidReason,
    lines: i.lines.map((l) => ({ description: l.description, sku: l.sku, imeis: l.imeis, quantity: l.quantity, unitCostCents: l.unitCostCents, amountCents: l.amountCents })),
  };
}

export type IntercompanyListItem = {
  id: string;
  number: string;
  transferId: string;
  transferNumber: string;
  seller: string;
  buyer: string;
  route: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  createdAt: string;
  voided: boolean;
};

/** Inter-company invoices of a period (for the accountant), of transfers from or to the given outlets. */
export async function listIntercompanyInvoices(db: TenantTx, filter: OutletFilter & { from?: Date; to?: Date; includeVoided?: boolean } = {}): Promise<IntercompanyListItem[]> {
  const outletIds = filter.outletId ? [filter.outletId] : filter.outletIds;
  const rows = await db.intercompanyInvoice.findMany({
    where: {
      createdAt: filter.from || filter.to ? { gte: filter.from, lt: filter.to } : undefined,
      ...(filter.includeVoided ? {} : { voidedAt: null }),
      ...(outletIds ? { transfer: { OR: [{ fromOutletId: { in: [...outletIds] } }, { toOutletId: { in: [...outletIds] } }] } } : {}),
    },
    include: { transfer: { select: { id: true, number: true } } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => {
    const seller = r.seller as IntercompanyParty;
    const buyer = r.buyer as IntercompanyParty;
    return {
      id: r.id,
      number: r.number,
      transferId: r.transfer.id,
      transferNumber: r.transfer.number,
      seller: seller.name,
      buyer: buyer.name,
      route: `${seller.outletCode} → ${buyer.outletCode}`,
      subtotalCents: r.subtotalCents,
      taxCents: r.taxCents,
      totalCents: r.totalCents,
      createdAt: r.createdAt.toISOString(),
      voided: r.voidedAt !== null,
    };
  });
}

const $ = (cents: number) => Math.round(cents) / 100;

export function intercompanyWorkbook(rows: IntercompanyListItem[], title: string): Uint8Array<ArrayBuffer> {
  const live = rows.filter((r) => !r.voided);
  const pairs = new Map<string, { seller: string; buyer: string; count: number; subtotal: number; tax: number; total: number }>();
  for (const r of live) {
    const key = `${r.seller}→${r.buyer}`;
    const p = pairs.get(key) ?? { seller: r.seller, buyer: r.buyer, count: 0, subtotal: 0, tax: 0, total: 0 };
    p.count += 1;
    p.subtotal += r.subtotalCents;
    p.tax += r.taxCents;
    p.total += r.totalCents;
    pairs.set(key, p);
  }
  return buildXlsx([
    {
      name: "Inter-company invoices",
      columns: [
        { header: "Date", width: 18 },
        { header: "Invoice", width: 16, type: "text" },
        { header: "Transfer", width: 16, type: "text" },
        { header: "Seller", width: 28 },
        { header: "Buyer", width: 28 },
        { header: "Outlets", width: 12 },
        { header: "Amount (cost)", type: "money", width: 14 },
        { header: "GST", type: "money" },
        { header: "Total", type: "money" },
        { header: "Voided", width: 8 },
      ],
      rows: rows.map((r) => [formatDateTime(r.createdAt), r.number, r.transferNumber, r.seller, r.buyer, r.route, $(r.subtotalCents), $(r.taxCents), $(r.totalCents), r.voided ? "Voided" : ""]),
      note: [title, "Transfers between outlets of different companies, at cost. Voided invoices are listed but not in the totals."],
    },
    {
      name: "By company",
      columns: [
        { header: "Seller", width: 28 },
        { header: "Buyer", width: 28 },
        { header: "Invoices", type: "number" },
        { header: "Amount (cost)", type: "money", width: 14 },
        { header: "GST", type: "money" },
        { header: "Total", type: "money" },
      ],
      rows: [...pairs.values()].map((p) => [p.seller, p.buyer, p.count, $(p.subtotal), $(p.tax), $(p.total)]),
    },
  ]);
}
