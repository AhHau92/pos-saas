/**
 * Receipt content. Pure module (used by the printed receipt, the customer's e-receipt page,
 * the e-receipt email and the WhatsApp message).
 *
 * A receipt is a document that was handed to the customer: it must show what was true at the
 * time of sale. Lines, prices and tax were always snapshotted on Sale / SaleItem; the header
 * (business name, UEN, GST no., outlet address, footer, cashier, the list of all outlets) is
 * snapshotted in Sale.receiptHeader at checkout. Sales made before snapshots existed fall back to the
 * current settings (ReceiptData.headerSnapshot = false).
 */
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";

/** One of the shop's outlets in the list at the bottom of the receipt */
export type ReceiptOutlet = { name: string; address: string | null; phone: string | null };

export type ReceiptHeader = {
  /** Brand / trading name */
  businessName: string;
  /** Legal entity the outlet trades as, when different from the brand (e.g. "ABC Mobile Pte Ltd") */
  legalName: string | null;
  /** Company registration no. (UEN) */
  registrationNo: string | null;
  /** GST registration no. */
  taxRegistrationNo: string | null;
  businessAddress: string | null;
  businessPhone: string | null;
  businessEmail: string | null;
  outletCode: string;
  outletName: string;
  outletAddress: string | null;
  outletPhone: string | null;
  cashierName: string;
  receiptFooter: string | null;
  /** Every active outlet at the time of sale ("Our outlets"); empty = not listed */
  outlets: ReceiptOutlet[];
};

/** "10 Anson Road\n#01-23\nSingapore 079903" → "10 Anson Road, #01-23, Singapore 079903" (tidy lists of outlets) */
export function addressOneLine(address: string): string {
  return address
    .split(/\s*\r?\n\s*/)
    .map((part) => part.trim().replace(/,$/, ""))
    .filter(Boolean)
    .join(", ");
}

/**
 * The outlets listed on receipts: all active outlets when the shop has two or more (one outlet is already in the
 * header). `listOutlets` order (by code).
 */
export function receiptOutlets(outlets: readonly { name: string; address: string | null; phone: string | null }[]): ReceiptOutlet[] {
  if (outlets.length < 2) return [];
  return outlets.map((o) => ({ name: o.name, address: o.address, phone: o.phone }));
}

export function buildReceiptHeader(input: {
  profile: {
    name: string;
    registrationNo: string | null;
    taxRegistrationNo: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    receiptFooter: string | null;
  };
  outlet: { code: string; name: string; address: string | null; phone: string | null };
  cashierName: string;
  /** The outlet's company (GST registration). Omitted = the business profile's own details. */
  legal?: { legalName: string | null; registrationNo: string | null; taxRegistrationNo: string | null };
  /** Sales receipts: all outlets (`receiptOutlets`) when the shop lists them */
  outlets?: ReceiptOutlet[];
}): ReceiptHeader {
  const { profile, outlet, legal } = input;
  return {
    businessName: profile.name,
    legalName: legal?.legalName && legal.legalName !== profile.name ? legal.legalName : null,
    registrationNo: legal ? legal.registrationNo : profile.registrationNo,
    taxRegistrationNo: legal ? legal.taxRegistrationNo : profile.taxRegistrationNo,
    businessAddress: profile.address,
    businessPhone: profile.phone,
    businessEmail: profile.email,
    outletCode: outlet.code,
    outletName: outlet.name,
    outletAddress: outlet.address,
    outletPhone: outlet.phone,
    cashierName: input.cashierName,
    receiptFooter: profile.receiptFooter,
    outlets: input.outlets ?? [],
  };
}

/** Reads Sale.receiptHeader (JSON). Returns null for sales made before snapshots existed. */
export function parseReceiptHeader(value: unknown): ReceiptHeader | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const text = (key: string): string | null => (typeof v[key] === "string" ? (v[key] as string) : null);
  const businessName = text("businessName");
  const outletName = text("outletName");
  if (!businessName || !outletName) return null;
  return {
    businessName,
    legalName: text("legalName"),
    registrationNo: text("registrationNo"),
    taxRegistrationNo: text("taxRegistrationNo"),
    businessAddress: text("businessAddress"),
    businessPhone: text("businessPhone"),
    businessEmail: text("businessEmail"),
    outletCode: text("outletCode") ?? "",
    outletName,
    outletAddress: text("outletAddress"),
    outletPhone: text("outletPhone"),
    cashierName: text("cashierName") ?? "",
    receiptFooter: text("receiptFooter"),
    // receipts issued before the outlet list existed have none
    outlets: Array.isArray(v.outlets)
      ? v.outlets.flatMap((o): ReceiptOutlet[] => {
          if (!o || typeof o !== "object") return [];
          const r = o as Record<string, unknown>;
          if (typeof r.name !== "string") return [];
          return [{ name: r.name, address: typeof r.address === "string" ? r.address : null, phone: typeof r.phone === "string" ? r.phone : null }];
        })
      : [],
  };
}

export type ReceiptData = {
  saleId: string;
  number: string;
  /** ISO date-time */
  createdAt: string;
  status: "COMPLETED" | "PARTIALLY_REFUNDED" | "REFUNDED";
  header: ReceiptHeader;
  /** false = old sale without a snapshot; the header shows the current settings */
  headerSnapshot: boolean;
  currency: string;
  taxName: string;
  taxRateBps: number;
  taxInclusive: boolean;
  customer: { name: string; phone: string | null; email: string | null } | null;
  items: {
    description: string;
    /** IMEI or serial number */
    imei: string | null;
    quantity: number;
    unitPriceCents: number;
    discountCents: number;
    totalCents: number;
    /** Last day of the warranty (ISO), null = none */
    warrantyUntil: string | null;
  }[];
  /** Exchange: what the customer brought back (its value paid for this sale) */
  exchange: {
    refundNumber: string;
    fromSaleNumber: string;
    items: { description: string; imei: string | null; quantity: number }[];
    creditCents: number;
    /** The replacement cost less: paid back to the customer */
    paidBackCents: number;
    paidBackMethod: string | null;
  } | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  changeCents: number;
  refundedCents: number;
  payments: { methodName: string; amountCents: number; tenderedCents: number | null }[];
  /** How many times the receipt was printed (0 = the next print is the original) */
  printCount: number;
};

/** GST-registered businesses issue tax invoices. */
export function receiptTitle(receipt: Pick<ReceiptData, "header">): "TAX INVOICE" | "RECEIPT" {
  return receipt.header.taxRegistrationNo ? "TAX INVOICE" : "RECEIPT";
}

/** 900 → "9", 850 → "8.5" */
export function formatTaxRate(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.?0+$/, "");
}

/** Shows only the last 4 digits of a phone number, e.g. "••••4567" (receipts that leave the shop). */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return digits;
  return `••••${digits.slice(-4)}`;
}

/** "jason@example.com" → "ja•••@example.com" */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!domain) return email;
  return `${local.slice(0, 2)}•••@${domain}`;
}

/**
 * Short plain-text receipt for WhatsApp (and the text part of the e-receipt email).
 * Contains the IMEI so the customer can use it for warranty claims.
 */
export function receiptText(receipt: ReceiptData, options: { link?: string | null } = {}): string {
  const money = (cents: number) => formatMoney(cents, receipt.currency);
  const h = receipt.header;
  const lines: string[] = [];
  lines.push(`${h.businessName} — ${receiptTitle(receipt) === "TAX INVOICE" ? "Tax invoice" : "Receipt"} ${receipt.number}`);
  lines.push(`${formatDateTime(receipt.createdAt)} · ${h.outletName}`);
  lines.push("");
  for (const item of receipt.items) {
    lines.push(`${item.quantity} x ${item.description} — ${money(item.totalCents)}`);
    if (item.imei) lines.push(`  IMEI/SN: ${item.imei}`);
    if (item.warrantyUntil) lines.push(`  Warranty until ${formatDate(item.warrantyUntil)}`);
    if (item.discountCents > 0) lines.push(`  (discount ${money(item.discountCents)})`);
  }
  lines.push("");
  lines.push(`Total: ${money(receipt.totalCents)}`);
  if (receipt.taxRateBps > 0) {
    lines.push(
      `${receipt.taxInclusive ? "Incl." : "Plus"} ${receipt.taxName} ${formatTaxRate(receipt.taxRateBps)}%: ${money(receipt.taxCents)}`,
    );
  }
  if (receipt.exchange) {
    const x = receipt.exchange;
    lines.push(`Exchange: brought back ${x.items.map((i) => `${i.description}${i.imei ? ` (${i.imei})` : ""}`).join(", ")} from ${x.fromSaleNumber} — ${money(x.creditCents)}`);
    if (x.paidBackCents > 0) lines.push(`Paid back to you${x.paidBackMethod ? ` (${x.paidBackMethod})` : ""}: ${money(x.paidBackCents)}`);
  }
  if (receipt.payments.length > 0) lines.push(`Paid by: ${receipt.payments.map((p) => p.methodName).join(", ")}`);
  if (receipt.refundedCents > 0) lines.push(`Refunded: ${money(receipt.refundedCents)}`);
  if (options.link) {
    lines.push("");
    lines.push(`View / download your receipt: ${options.link}`);
  }
  lines.push("");
  lines.push(`Thank you for shopping at ${h.businessName}!`);
  return lines.join("\n");
}
