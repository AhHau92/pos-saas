/**
 * A4 PDF of a receipt / tax invoice (customer's e-receipt "Download PDF", the e-receipt email attachment, the sale
 * page). Drawn only from the sale's snapshot (ReceiptData), like the printed receipt — never from live settings.
 * Standard PDF fonts: English / Western letters only. Customer phone numbers are masked (the PDF leaves the shop).
 */
import { formatMoney } from "@/lib/money";
import { A4, PdfDocument, wrapText, type PdfColor, type PdfFont } from "@/lib/pdf";
import { formatDate, formatDateTime } from "@/lib/time";
import { formatTaxRate, maskPhone, receiptTitle, type ReceiptData } from "./receipt";

const MARGIN = 42;
const RIGHT = A4.width - MARGIN;
const WIDTH = RIGHT - MARGIN;
/** Content stops here; the page footer goes below */
const BOTTOM = A4.height - 56;
const GREY: PdfColor = 0.4;
const RULE: PdfColor = 0.78;
const RED: PdfColor = [0.72, 0.1, 0.2];
/** Items table: x of the left-aligned columns, right edge of the number columns */
const COL = { index: MARGIN, desc: MARGIN + 22, qty: 372, unit: 462, amount: RIGHT };
const DESC_WIDTH = COL.qty - 36 - COL.desc;
/** Totals / payments: labels start here, amounts end at RIGHT */
const TOTALS_X = RIGHT - 210;

export function receiptPdfFileName(receipt: Pick<ReceiptData, "number">): string {
  return `${receipt.number.replace(/[^\w.-]/g, "_")}.pdf`;
}

export function receiptPdf(
  receipt: ReceiptData,
  options: { maskCustomerPhone?: boolean; createdAt?: Date } = {},
): Uint8Array<ArrayBuffer> {
  const money = (cents: number) => formatMoney(cents, receipt.currency);
  const h = receipt.header;
  const title = receiptTitle(receipt);
  const rate = formatTaxRate(receipt.taxRateBps);
  const pdf = new PdfDocument({
    title: `${title === "TAX INVOICE" ? "Tax invoice" : "Receipt"} ${receipt.number}`,
    author: h.businessName,
    createdAt: options.createdAt,
  });

  /** Top of the next line on the current page */
  let y = MARGIN;
  /** Writes one line of text whose top is at `y`, then moves `y` down */
  const write = (x: number, text: string, o: { font?: PdfFont; size?: number; color?: PdfColor; align?: "left" | "right" | "center"; gap?: number } = {}) => {
    const size = o.size ?? 9.5;
    pdf.text(x, y + size * 0.8, text, { font: o.font, size, color: o.color, align: o.align });
    y += size * (o.gap ?? 1.35);
  };
  const ensure = (height: number, again?: () => void) => {
    if (y + height <= BOTTOM) return;
    pdf.addPage();
    y = MARGIN;
    again?.();
  };
  const rule = (color: PdfColor = RULE, width = 0.6) => pdf.line(MARGIN, y, RIGHT, y, { color, width });
  /** Label on the left of the totals block, amount at the right edge */
  const amountRow = (label: string, amount: string, o: { font?: PdfFont; size?: number; color?: PdfColor } = {}) => {
    const size = o.size ?? 9.5;
    pdf.text(TOTALS_X, y + size * 0.8, label, { font: o.font, size, color: o.color });
    pdf.text(RIGHT, y + size * 0.8, amount, { font: o.font, size, color: o.color, align: "right" });
    y += size * 1.45;
  };

  // ── our business (left) and the document (right)
  const top = y;
  write(MARGIN, h.legalName ?? h.businessName, { font: "bold", size: 15, gap: 1.3 });
  if (h.legalName) write(MARGIN, h.businessName, { size: 9.5 });
  if (h.registrationNo) write(MARGIN, `UEN: ${h.registrationNo}`, { size: 9, color: GREY });
  if (h.taxRegistrationNo) write(MARGIN, `${receipt.taxName} Reg No: ${h.taxRegistrationNo}`, { size: 9, color: GREY });
  y += 4;
  write(MARGIN, h.outletName, { font: "bold", size: 9.5 });
  for (const line of h.outletAddress ? wrapText(h.outletAddress, "regular", 9, 280) : []) write(MARGIN, line, { size: 9 });
  if (h.outletPhone) write(MARGIN, `Tel: ${h.outletPhone}`, { size: 9 });
  if (h.businessEmail) write(MARGIN, h.businessEmail, { size: 9 });
  const leftEnd = y;

  y = top;
  write(RIGHT, title, { font: "bold", size: 17, align: "right", gap: 1.6 });
  const meta: [string, string][] = [
    ["No.", receipt.number],
    ["Date", formatDateTime(receipt.createdAt)],
  ];
  if (h.cashierName) meta.push(["Served by", h.cashierName]);
  if (receipt.status !== "COMPLETED") meta.push(["Status", receipt.status === "REFUNDED" ? "Refunded" : "Partly refunded"]);
  for (const [label, value] of meta) {
    pdf.text(RIGHT - 190, y + 7.6, label, { size: 9, color: GREY });
    write(RIGHT, value, { size: 9.5, align: "right", gap: 1.5 });
  }
  y = Math.max(leftEnd, y) + 12;

  // ── customer
  if (receipt.customer) {
    const phone = options.maskCustomerPhone === false ? receipt.customer.phone : maskPhone(receipt.customer.phone);
    write(MARGIN, "CUSTOMER", { font: "bold", size: 8, color: GREY });
    write(MARGIN, receipt.customer.name, { size: 10 });
    if (phone) write(MARGIN, phone, { size: 9, color: GREY });
    y += 8;
  }

  // ── items
  const tableHeader = () => {
    pdf.rect(MARGIN, y, WIDTH, 18, { fill: 0.93 });
    const base = y + 12;
    pdf.text(COL.index + 2, base, "#", { font: "bold", size: 8.5 });
    pdf.text(COL.desc, base, "Description", { font: "bold", size: 8.5 });
    pdf.text(COL.qty, base, "Qty", { font: "bold", size: 8.5, align: "right" });
    pdf.text(COL.unit, base, "Unit price", { font: "bold", size: 8.5, align: "right" });
    pdf.text(COL.amount - 2, base, "Amount", { font: "bold", size: 8.5, align: "right" });
    y += 24;
  };
  tableHeader();
  receipt.items.forEach((item, index) => {
    const description = wrapText(item.description, "regular", 9.5, DESC_WIDTH);
    const details = [item.imei ? `IMEI/SN: ${item.imei}` : null, item.warrantyUntil ? `Warranty until ${formatDate(item.warrantyUntil)}` : null].filter(
      (line): line is string => line !== null,
    );
    const height = description.length * 12.8 + details.length * 11.5 + (item.discountCents > 0 ? 12 : 0) + 8;
    ensure(height, tableHeader);
    const base = y + 7.6;
    pdf.text(COL.index + 2, base, String(index + 1), { size: 9, color: GREY });
    pdf.text(COL.qty, base, String(item.quantity), { size: 9.5, align: "right" });
    pdf.text(COL.unit, base, money(item.unitPriceCents), { size: 9.5, align: "right" });
    pdf.text(COL.amount - 2, base, money(item.unitPriceCents * item.quantity), { size: 9.5, align: "right" });
    for (const line of description) write(COL.desc, line, { size: 9.5 });
    for (const line of details) write(COL.desc, line, { size: 8.5, color: GREY });
    if (item.discountCents > 0) {
      pdf.text(COL.desc, y + 7.2, "Discount", { size: 9, color: GREY });
      write(COL.amount - 2, `-${money(item.discountCents)}`, { size: 9, align: "right" });
    }
    y += 3;
    pdf.line(MARGIN, y, RIGHT, y, { color: 0.88, width: 0.5 });
    y += 6;
  });

  // ── totals
  ensure(90);
  y += 4;
  if (!receipt.taxInclusive) {
    amountRow("Subtotal", money(receipt.subtotalCents));
    if (receipt.taxRateBps > 0) amountRow(`${receipt.taxName} ${rate}%`, money(receipt.taxCents));
  }
  pdf.line(TOTALS_X, y, RIGHT, y, { color: 0.2, width: 0.8 });
  y += 5;
  amountRow("TOTAL", money(receipt.totalCents), { font: "bold", size: 12 });
  if (receipt.taxInclusive && receipt.taxRateBps > 0) amountRow(`Incl. ${receipt.taxName} ${rate}%`, money(receipt.taxCents), { size: 9, color: GREY });

  // ── exchange: what the customer brought back paid for this sale
  if (receipt.exchange) {
    const x = receipt.exchange;
    ensure(40 + x.items.length * 24);
    y += 8;
    write(TOTALS_X, "EXCHANGE", { font: "bold", size: 8, color: GREY });
    write(TOTALS_X, `Brought back from ${x.fromSaleNumber}:`, { size: 9 });
    for (const item of x.items) {
      for (const line of wrapText(`${item.quantity} x ${item.description}`, "regular", 9, RIGHT - TOTALS_X)) write(TOTALS_X, line, { size: 9 });
      if (item.imei) write(TOTALS_X, `IMEI/SN: ${item.imei}`, { size: 8.5, color: GREY });
    }
    amountRow(`Value (${x.refundNumber})`, money(x.creditCents));
  }

  // ── how it was paid
  const payments = receipt.payments.length + (receipt.changeCents > 0 ? 1 : 0) + (receipt.refundedCents > 0 ? 1 : 0) + 2;
  ensure(payments * 14 + 10);
  y += 8;
  write(TOTALS_X, "PAYMENT", { font: "bold", size: 8, color: GREY });
  for (const p of receipt.payments) amountRow(p.methodName, money(p.tenderedCents ?? p.amountCents));
  if (receipt.changeCents > 0) amountRow("Change", money(receipt.changeCents), { font: "bold" });
  if (receipt.exchange && receipt.exchange.paidBackCents > 0) {
    const method = receipt.exchange.paidBackMethod ? ` (${receipt.exchange.paidBackMethod})` : "";
    amountRow(`Paid back${method}`, money(receipt.exchange.paidBackCents), { font: "bold" });
  }
  if (receipt.refundedCents > 0) amountRow("Refunded", `-${money(receipt.refundedCents)}`, { color: RED });

  // ── footer text and thank you
  y += 14;
  const footer = h.receiptFooter ? wrapText(h.receiptFooter, "regular", 9, WIDTH) : [];
  ensure(footer.length * 12 + 30);
  rule();
  y += 10;
  for (const line of footer) write(A4.width / 2, line, { size: 9, color: GREY, align: "center" });
  write(A4.width / 2, "Thank you!", { font: "bold", size: 10, align: "center" });

  // ── our outlets (snapshot at the time of sale)
  if (h.outlets.length > 0) {
    const columns = Math.min(3, h.outlets.length);
    const gap = 14;
    const cellWidth = (WIDTH - gap * (columns - 1)) / columns;
    const cells = h.outlets.map((o) => ({
      name: wrapText(o.name, "bold", 8.5, cellWidth),
      lines: [...(o.address ? wrapText(o.address, "regular", 8, cellWidth) : []), ...(o.phone ? [`Tel: ${o.phone}`] : [])],
    }));
    const heightOf = (c: (typeof cells)[number]) => c.name.length * 11 + c.lines.length * 10.5;
    ensure(30 + Math.max(...cells.slice(0, columns).map(heightOf)));
    y += 12;
    write(A4.width / 2, "OUR OUTLETS", { font: "bold", size: 8, color: GREY, align: "center", gap: 1.8 });
    for (let start = 0; start < cells.length; start += columns) {
      const row = cells.slice(start, start + columns);
      const rowHeight = Math.max(...row.map(heightOf));
      ensure(rowHeight + 6);
      const rowTop = y;
      row.forEach((cell, i) => {
        y = rowTop;
        const x = MARGIN + i * (cellWidth + gap);
        for (const line of cell.name) write(x, line, { font: "bold", size: 8.5, gap: 1.3 });
        for (const line of cell.lines) write(x, line, { size: 8, color: GREY, gap: 1.3 });
      });
      y = rowTop + rowHeight + 8;
    }
  }

  // ── page footers
  const pages = pdf.pageCount;
  for (let i = 0; i < pages; i++) {
    pdf.onPage(i, () => {
      const text = pages > 1 ? `${receipt.number} · Page ${i + 1} of ${pages}` : receipt.number;
      pdf.text(A4.width / 2, A4.height - 30, text, { size: 7.5, color: 0.55, align: "center" });
    });
  }
  return pdf.toBytes();
}
