/**
 * The PDF writer (src/lib/pdf.ts) and the A4 receipt PDF, plus the list of outlets on receipts. Run: npm test
 */
import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { PdfDocument, textWidth, winAnsiBytes, wrapText } from "../src/lib/pdf";
import { addressOneLine, buildReceiptHeader, parseReceiptHeader, receiptOutlets, type ReceiptData } from "../src/modules/sales/receipt";
import { receiptEmailHtml, receiptEmailText } from "../src/modules/sales/receipt-email";
import { receiptPdf, receiptPdfFileName } from "../src/modules/sales/receipt-pdf";

const OUTLETS = [
  { name: "Main Store", address: "10 Anson Road\n#01-23\nSingapore 079903", phone: "6000 0000" },
  { name: "Orchard", address: "Orchard Road, Singapore", phone: "6000 0001" },
  { name: "Toa Payoh", address: null, phone: null },
];

function receipt(overrides: Partial<ReceiptData> = {}): ReceiptData {
  return {
    saleId: "s1",
    number: "HQ-2026-000123",
    createdAt: "2026-12-09T07:29:00.000Z",
    status: "COMPLETED",
    header: buildReceiptHeader({
      profile: {
        name: "Demo Phone Shop",
        registrationNo: "201912345K",
        taxRegistrationNo: "M2-1234567-8",
        address: null,
        phone: null,
        email: "hello@example.com",
        receiptFooter: "Thank you for shopping with us (come again)",
      },
      outlet: { code: "HQ", name: "Main Store", address: "10 Anson Road", phone: "6000 0000" },
      cashierName: "Mandy",
      outlets: receiptOutlets(OUTLETS),
    }),
    headerSnapshot: true,
    currency: "SGD",
    taxName: "GST",
    taxRateBps: 900,
    taxInclusive: true,
    customer: { name: "Tan Ah Kow", phone: "+65 9123 4567", email: null },
    items: [
      { description: "iPhone 16 Pro 256GB (Café edition)", imei: "356789012345678", quantity: 1, unitPriceCents: 179800, discountCents: 5000, totalCents: 174800, warrantyUntil: "2027-12-08T16:00:00.000Z" },
      { description: "Case (black)", imei: null, quantity: 2, unitPriceCents: 2900, discountCents: 0, totalCents: 5800, warrantyUntil: null },
    ],
    exchange: null,
    subtotalCents: 180600,
    discountCents: 5000,
    taxCents: 14912,
    totalCents: 180600,
    changeCents: 0,
    refundedCents: 0,
    payments: [{ methodName: "NETS", amountCents: 180600, tenderedCents: null }],
    printCount: 0,
    ...overrides,
  };
}

/** All page content streams, inflated, as text */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const start = raw.indexOf("stream\n", from);
    if (start < 0) break;
    const end = raw.indexOf("\nendstream", start);
    out.push(inflateSync(raw.subarray(start + 7, end)).toString("latin1"));
    from = end + 10;
  }
  return out.join("\n");
}

test("WinAnsi text: Western letters kept, other scripts become ?", () => {
  assert.deepEqual(winAnsiBytes("Café — 3 × •"), [0x43, 0x61, 0x66, 0xe9, 0x20, 0x97, 0x20, 0x33, 0x20, 0xd7, 0x20, 0x95]);
  assert.deepEqual(winAnsiBytes("手机 €5"), [0x3f, 0x3f, 0x20, 0x80, 0x35]);
  // narrow no-break space from date formatting → space
  assert.deepEqual(winAnsiBytes("3:29 pm"), [...Buffer.from("3:29 pm", "latin1")]);
});

test("text width and wrapping use the Helvetica metrics", () => {
  // H 722 + e 556 + l 222 + l 222 + o 556 = 2278 units
  assert.equal(textWidth("Hello", "regular", 10), 22.78);
  assert.ok(textWidth("Hello", "bold", 10) > textWidth("Hello", "regular", 10));
  const lines = wrapText("Spigen Tough Armor case for iPhone 16 Pro with a very long description", "regular", 9.5, 120);
  assert.ok(lines.length >= 3);
  for (const line of lines) assert.ok(textWidth(line, "regular", 9.5) <= 120, line);
  assert.equal(lines.join(" "), "Spigen Tough Armor case for iPhone 16 Pro with a very long description");
  // own line breaks are kept; a word longer than the line is cut
  assert.deepEqual(wrapText("a\nb", "regular", 10, 100), ["a", "b"]);
  assert.ok(wrapText("x".repeat(200), "regular", 10, 50).every((l) => textWidth(l, "regular", 10) <= 50));
});

test("PDF file: header, cross-reference offsets, trailer", () => {
  const pdf = new PdfDocument({ title: "Test", createdAt: new Date("2026-12-09T00:00:00Z") });
  pdf.text(40, 40, "Hello (world) \\ ok");
  pdf.addPage();
  pdf.line(40, 60, 200, 60);
  pdf.rect(40, 80, 100, 20);
  const bytes = pdf.toBytes();
  const raw = Buffer.from(bytes).toString("latin1");
  assert.ok(raw.startsWith("%PDF-1.4\n"));
  assert.ok(raw.endsWith("%%EOF\n"));
  assert.match(raw, /\/Count 2/);
  // every xref entry points at "<n> 0 obj"
  const startxref = Number(/startxref\n(\d+)/.exec(raw)![1]);
  const table = raw.slice(startxref).split("\n");
  const count = Number(table[1].split(" ")[1]);
  for (let n = 1; n < count; n++) {
    const offset = Number(table[2 + n].slice(0, 10));
    assert.ok(raw.startsWith(`${n} 0 obj`, offset), `object ${n} at ${offset}`);
  }
  // ( ) and \ are escaped in strings
  assert.match(pdfText(bytes), /\(Hello \\\(world\\\) \\\\ ok\) Tj/);
});

test("receipt PDF: what the printed receipt has, phone masked, outlets listed", () => {
  const r = receipt();
  const text = pdfText(receiptPdf(r));
  for (const s of ["TAX INVOICE", "HQ-2026-000123", "UEN 201912345K \\267 GST Reg No M2-1234567-8", "Served by", "Mandy", "IMEI/SN: 356789012345678", "Discount", "TOTAL", "Incl. GST 9%", "NETS", "OUR OUTLETS", "Main Store", "10 Anson Road, #01-23, Singapore 079903", "Orchard Road, Singapore", "Tel 6000 0001", "Toa Payoh", "Thank you for shopping with us \\(come again\\)"]) {
    assert.ok(text.includes(`${s}`), s);
  }
  assert.ok(text.includes("Caf\\351 edition"), "é as WinAnsi");
  assert.ok(text.includes("\\225\\225\\225\\2254567"), "masked phone");
  assert.ok(!text.includes("9123 4567") && !text.includes("+65"), "no full phone number");
  assert.equal(receiptPdfFileName(r), "HQ-2026-000123.pdf");
});

test("receipt PDF: not GST-registered = RECEIPT; long sales go on several pages; refunds shown", () => {
  const r = receipt({
    header: { ...receipt().header, taxRegistrationNo: null, outlets: [] },
    status: "PARTIALLY_REFUNDED",
    refundedCents: 2900,
    items: Array.from({ length: 60 }, (_, i) => ({ description: `Cable ${i + 1}`, imei: null, quantity: 1, unitPriceCents: 990, discountCents: 0, totalCents: 990, warrantyUntil: null })),
  });
  const bytes = receiptPdf(r);
  const raw = Buffer.from(bytes).toString("latin1");
  const pages = Number(/\/Count (\d+)/.exec(raw)![1]);
  assert.ok(pages >= 2, `${pages} pages`);
  const text = pdfText(bytes);
  assert.ok(text.includes("(RECEIPT) Tj"));
  assert.ok(!text.includes("TAX INVOICE"));
  assert.ok(text.includes("Partly refunded"));
  assert.ok(text.includes("Refunded"));
  assert.ok(text.includes(`Page ${pages} of ${pages}`));
  // the table header is repeated on every page
  assert.equal(text.split("(Unit price) Tj").length - 1, pages);
  assert.ok(!text.includes("OUR OUTLETS"));
});

test("outlets on receipts: only with 2 or more; old snapshots have none", () => {
  assert.deepEqual(receiptOutlets([OUTLETS[0]]), []);
  assert.equal(receiptOutlets(OUTLETS).length, 3);
  const header = receipt().header;
  const stored = JSON.parse(JSON.stringify(header));
  assert.deepEqual(parseReceiptHeader(stored)?.outlets, header.outlets);
  delete stored.outlets;
  assert.deepEqual(parseReceiptHeader(stored)?.outlets, []);
  assert.deepEqual(parseReceiptHeader({ ...stored, outlets: [{ name: "A", address: 5 }, "x", null] })?.outlets, [{ name: "A", address: null, phone: null }]);
});

test("addresses on one line for the outlet list", () => {
  assert.equal(addressOneLine("10 Anson Road\n#01-23 International Plaza\nSingapore 079903"), "10 Anson Road, #01-23 International Plaza, Singapore 079903");
  assert.equal(addressOneLine("Blk 1,\r\n  Street 2 \n\n"), "Blk 1, Street 2");
  assert.equal(addressOneLine("One line already"), "One line already");
});

test("e-receipt email: outlets and the attached PDF mentioned", () => {
  const r = receipt();
  const html = receiptEmailHtml(r, { link: null, pdfAttached: true });
  assert.ok(html.includes("OUR OUTLETS"));
  assert.ok(html.includes("Orchard Road, Singapore"));
  assert.ok(html.includes("10 Anson Road, #01-23, Singapore 079903"));
  assert.ok(html.includes("Tel 6000 0001"));
  assert.ok(html.includes("attached as a PDF"));
  const text = receiptEmailText(r, { link: null, pdfAttached: true });
  assert.ok(text.includes("Our outlets:"));
  assert.ok(text.includes("Main Store · 10 Anson Road, #01-23, Singapore 079903 · Tel 6000 0000"));
  assert.ok(!receiptEmailHtml(receipt({ header: { ...r.header, outlets: [] } })).includes("OUR OUTLETS"));
});
