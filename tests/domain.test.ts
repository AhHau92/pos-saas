/**
 * Unit tests for pure domain logic. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { allocatePayments, lineTax, priceLines, refundAmountForLine } from "../src/modules/sales/pricing";
import {
  isValidImei,
  luhnValid,
  normalizeGrade,
  parseBatteryHealth,
  parseIdentifierInput,
} from "../src/modules/inventory/imei";
import { canBeReacquired, canTransition, UNIT_STATUSES } from "../src/modules/inventory/unit-state";
import { expectedCreditFor, SUPPLIER_RETURN_OUTCOMES } from "../src/modules/purchasing/supplier-returns";
import { outstandingQuantity, transferStatusAfter } from "../src/modules/transfers/transfer-status";
import { suggestSku, variantLabel } from "../src/modules/products/sku";
import { normalizeCatalogName, sameCatalogName } from "../src/modules/products/catalog";
import { parseMoneyToCents } from "../src/lib/money";
import { parseDateInput, startOfDay, timeZoneOffsetMinutes, yearInTimeZone } from "../src/lib/time";
import { hashPassword, verifyPassword } from "../src/lib/auth/password";
import { signToken, verifyToken, type TenantSessionPayload } from "../src/lib/auth/session";
import { accessOf, ASSIGNABLE_PERMISSIONS, can, DEFAULT_ROLES, NEW_PERMISSIONS, OWNER_ACCESS } from "../src/lib/auth/permissions";
import { categoryKey, detectImageType } from "../src/modules/expenses/expenses";
import { CASH_CATEGORY_LABELS, CASH_OUT_CATEGORIES, settlementDifference } from "../src/modules/sales/cash";
import { allOutletsLabel, outletCondition, outletScope } from "../src/lib/outlet-filter";
import { worksAt } from "../src/lib/service-context";

// the roles every shop starts with
const roleAccess = (legacy: "OWNER" | "MANAGER" | "CASHIER") => accessOf(DEFAULT_ROLES.find((r) => r.legacy === legacy));
const OWNER = roleAccess("OWNER");
const MANAGER = roleAccess("MANAGER");
const CASHIER = roleAccess("CASHIER");
import { demoImei } from "../scripts/lib/demo-imei";
import { isValidEmail, normalizeEmail, whatsappLink, whatsappNumber } from "../src/lib/contact";
import {
  buildReceiptHeader,
  formatTaxRate,
  maskPhone,
  parseReceiptHeader,
  receiptText,
  type ReceiptData,
} from "../src/modules/sales/receipt";
import { escapeHtml, receiptEmailHtml, receiptEmailSubject, receiptEmailText } from "../src/modules/sales/receipt-email";
import {
  failedChecks,
  maskIdNumber,
  missingRequiredChecks,
  normalizeSellerId,
  sellerDeclaration,
  tradeInTotal,
} from "../src/modules/sales/tradein";
import { effectiveTax } from "../src/modules/outlets/tax";
import { depositTax, netDeposit, orderHref, orderItemReady, orderSummary, orderTotal, overdueDays } from "../src/modules/sales/orders";
import {
  canMoveRepair,
  daysSince,
  readRepairCondition,
  REPAIR_ACTIVE,
  REPAIR_TRANSITIONS,
  repairLineDescription,
  repairMessage,
  repairTotals,
  type RepairStatusValue,
} from "../src/modules/sales/repairs";
import {
  denominationLabel,
  denominationsFor,
  denominationTotal,
  differenceLabel,
  expectedCash,
  isCategoryFor,
} from "../src/modules/sales/cash";

test("GST 9% inclusive: tax is contained in the price", () => {
  assert.equal(lineTax(109000, 900, true), 9000); // $1090 incl. → $90 GST
  assert.equal(lineTax(100000, 900, false), 9000); // $1000 excl. → +$90
  assert.equal(lineTax(5000, 0, true), 0);
});

test("priceLines: discounts, inclusive tax and totals", () => {
  const totals = priceLines(
    [
      { quantity: 1, unitPriceCents: 159900, discountCents: 10000 }, // phone 1599 - 100
      { quantity: 2, unitPriceCents: 2990, discountCents: 0 }, // 2 cases @ 29.90
    ],
    900,
    true,
  );
  assert.equal(totals.subtotalCents, 149900 + 5980);
  assert.equal(totals.totalCents, 155880);
  assert.equal(totals.discountCents, 10000);
  assert.equal(totals.taxCents, lineTax(149900, 900, true) + lineTax(5980, 900, true));
});

test("priceLines: exclusive tax is added on top", () => {
  const totals = priceLines([{ quantity: 1, unitPriceCents: 10000, discountCents: 0 }], 900, false);
  assert.equal(totals.taxCents, 900);
  assert.equal(totals.totalCents, 10900);
});

test("priceLines rejects bad input", () => {
  assert.throws(() => priceLines([{ quantity: 0, unitPriceCents: 100, discountCents: 0 }], 900, true));
  assert.throws(() => priceLines([{ quantity: 1, unitPriceCents: 100, discountCents: 101 }], 900, true));
});

test("allocatePayments: cash change", () => {
  const r = allocatePayments(155880, [
    { paymentMethodId: "nets", methodName: "NETS", isCash: false, amountCents: 100000 },
    { paymentMethodId: "cash", methodName: "Cash", isCash: true, amountCents: 60000 },
  ]);
  assert.equal(r.changeCents, 4120);
  assert.equal(r.paidCents, 160000);
  assert.equal(r.payments.reduce((s, p) => s + p.amountCents, 0), 155880);
  assert.equal(r.payments[1].tenderedCents, 60000);
  assert.equal(r.payments[1].amountCents, 55880);
});

test("allocatePayments: non-cash overpay and short payment are rejected", () => {
  assert.throws(() =>
    allocatePayments(1000, [{ paymentMethodId: "card", methodName: "Card", isCash: false, amountCents: 1200 }]),
  );
  assert.throws(() =>
    allocatePayments(1000, [{ paymentMethodId: "cash", methodName: "Cash", isCash: true, amountCents: 900 }]),
  );
});

test("refundAmountForLine: proportional, last refund takes remainder", () => {
  const line = { quantity: 3, totalCents: 1000, refundedQuantity: 0, refundedCents: 0 };
  const first = refundAmountForLine(line, 1);
  assert.equal(first, 333);
  const second = refundAmountForLine({ ...line, refundedQuantity: 1, refundedCents: first }, 2);
  assert.equal(first + second, 1000);
  assert.throws(() => refundAmountForLine({ ...line, refundedQuantity: 3, refundedCents: 1000 }, 1));
});

test("IMEI validation (Luhn)", () => {
  assert.equal(luhnValid("490154203237518"), true);
  assert.equal(isValidImei("490154203237518"), true);
  assert.equal(isValidImei("490154203237519"), false);
  assert.equal(isValidImei("49015420323751"), false);
});

test("demo IMEIs are valid and unique", () => {
  const set = new Set<string>();
  for (let i = 1; i <= 1000; i++) {
    const imei = demoImei(i);
    assert.equal(isValidImei(imei), true, imei);
    set.add(imei);
  }
  assert.equal(set.size, 1000);
});

test("IMEI input: newline, comma and space separated lists", () => {
  // the case reported from testing: two IMEIs separated by a comma
  const commaList = parseIdentifierInput("359900000005007, 359900000005015");
  assert.deepEqual(
    commaList.identifiers.map((i) => i.imei),
    ["359900000005007", "359900000005015"],
  );
  assert.equal(commaList.errors.length, 0);

  assert.equal(parseIdentifierInput("359900000005007\n359900000005015\r\n359900000005023").identifiers.length, 3);
  assert.equal(parseIdentifierInput("359900000005007 359900000005015").identifiers.length, 2);
  assert.equal(parseIdentifierInput("359900000005007;359900000005015\t359900000005023").identifiers.length, 3);
});

test("IMEI input: spaced IMEI, glued IMEIs and serial numbers", () => {
  // an IMEI printed with spaces on the box stays one IMEI
  assert.deepEqual(parseIdentifierInput("35 990000 000500 7").identifiers, [{ imei: "359900000005007", serialNumber: null }]);
  // a scanner without Enter glues IMEIs together
  assert.equal(parseIdentifierInput("359900000005007359900000005015").identifiers.length, 2);
  assert.deepEqual(parseIdentifierInput("c02xk1jhjg5j").identifiers, [{ imei: null, serialNumber: "C02XK1JHJG5J" }]);
});

test("IMEI input: bad values and duplicates are reported, never guessed", () => {
  // the old "IMEI,GRADE,BATTERY" format is no longer read as grade/battery
  const oldFormat = parseIdentifierInput("359900000005007,A,87");
  assert.equal(oldFormat.identifiers.length, 1);
  assert.deepEqual(oldFormat.invalidTokens, ["A", "87"]);

  const bad = parseIdentifierInput("359900000005008\n35990000000500\n359900000005007\n359900000005007");
  assert.equal(bad.identifiers.length, 1);
  assert.equal(bad.errors.length, 3); // wrong check digit, 14 digits, duplicate
  assert.deepEqual(bad.invalidTokens, ["359900000005008", "35990000000500"]);
});

test("grade and battery health validation", () => {
  assert.equal(normalizeGrade("a"), "A");
  assert.equal(normalizeGrade(" b "), "B");
  assert.equal(normalizeGrade("A+"), "A+");
  assert.equal(normalizeGrade(""), null);
  assert.equal(normalizeGrade(null), null);
  assert.throws(() => normalizeGrade("35990"));
  assert.throws(() => normalizeGrade("Z"));
  assert.equal(parseBatteryHealth("87"), 87);
  assert.equal(parseBatteryHealth("87%"), 87);
  assert.equal(parseBatteryHealth(""), null);
  assert.equal(parseBatteryHealth(100), 100);
  assert.throws(() => parseBatteryHealth("101"));
  assert.throws(() => parseBatteryHealth("8.5"));
});

test("unit state machine", () => {
  assert.equal(canTransition("IN_STOCK", "SOLD"), true);
  assert.equal(canTransition("IN_TRANSIT", "SOLD"), false);
  assert.equal(canTransition("IN_TRANSIT", "IN_STOCK"), true); // received, or returned to the sender
  assert.equal(canTransition("IN_TRANSIT", "WRITTEN_OFF"), true); // lost in transit
  assert.equal(canTransition("SOLD", "IN_STOCK"), true);
  assert.equal(canTransition("SOLD", "IN_TRANSIT"), false);
  assert.equal(canTransition("WRITTEN_OFF", "SOLD"), false);
  for (const s of UNIT_STATUSES) assert.equal(canTransition(s, s), false);
  // not for sale: reserved / in repair / on hold
  assert.equal(canTransition("IN_STOCK", "RESERVED"), true);
  assert.equal(canTransition("RESERVED", "SOLD"), false, "a reserved phone is released by its order first");
  assert.equal(canTransition("RESERVED", "IN_TRANSIT"), false);
  assert.equal(canTransition("IN_STOCK", "IN_REPAIR"), true);
  assert.equal(canTransition("DEFECTIVE", "IN_REPAIR"), true);
  assert.equal(canTransition("IN_REPAIR", "IN_STOCK"), true);
  assert.equal(canTransition("IN_REPAIR", "SOLD"), false);
  assert.equal(canTransition("ON_HOLD", "WRITTEN_OFF"), true);
  assert.equal(canTransition("ON_HOLD", "IN_TRANSIT"), false);
  // sent back to the supplier (supplier return), and back if the supplier rejects it
  for (const from of ["IN_STOCK", "ON_HOLD", "DEFECTIVE"] as const) assert.equal(canTransition(from, "RETURNED"), true);
  for (const from of ["SOLD", "IN_TRANSIT", "RESERVED", "IN_REPAIR", "WRITTEN_OFF"] as const) assert.equal(canTransition(from, "RETURNED"), false);
  for (const to of ["IN_STOCK", "ON_HOLD", "DEFECTIVE"] as const) assert.equal(canTransition("RETURNED", to), true);
  assert.equal(canTransition("RETURNED", "SOLD"), false);
  assert.equal(canTransition("RETURNED", "IN_TRANSIT"), false);
  // a phone that went back (credited) can be bought in again later; one in our stock cannot
  assert.equal(canBeReacquired("RETURNED"), true);
  assert.equal(canBeReacquired("SOLD"), true);
  assert.equal(canBeReacquired("IN_STOCK"), false);
  assert.equal(canBeReacquired("ON_HOLD"), false);
});

test("supplier return: credit expected for the lines answered with credit", () => {
  assert.equal(
    expectedCreditFor([
      { quantity: 1, creditCents: 140000, outcome: "CREDIT" },
      { quantity: 3, creditCents: 1200, outcome: "CREDIT" },
      { quantity: 1, creditCents: 150000, outcome: "REPLACEMENT" },
      { quantity: 2, creditCents: 500, outcome: "REJECTED" },
      { quantity: 2, creditCents: 500, outcome: null },
    ]),
    143600,
  );
  assert.deepEqual([...SUPPLIER_RETURN_OUTCOMES], ["CREDIT", "REPLACEMENT", "REJECTED"]);
});

test("transfer status: partial receipt, losses and returns", () => {
  const item = (quantity: number, received = 0, lost = 0, returned = 0) => ({
    quantity,
    receivedQuantity: received,
    lostQuantity: lost,
    returnedQuantity: returned,
  });
  assert.equal(outstandingQuantity(item(10, 6, 1, 2)), 1);
  assert.equal(transferStatusAfter([item(1), item(10)]), "IN_TRANSIT");
  assert.equal(transferStatusAfter([item(1, 1), item(10, 4)]), "PARTIALLY_RECEIVED");
  assert.equal(transferStatusAfter([item(1, 1), item(10, 10)]), "RECEIVED");
  assert.equal(transferStatusAfter([item(1, 0, 1), item(10, 10)]), "CLOSED"); // one phone lost
  assert.equal(transferStatusAfter([item(1, 1), item(10, 8, 0, 2)]), "CLOSED"); // 2 cases went back
  assert.equal(transferStatusAfter([item(1, 0, 0, 1), item(10, 0, 0, 10)]), "CANCELLED"); // nothing left the shop
  assert.equal(transferStatusAfter([item(1, 0, 1), item(10)]), "IN_TRANSIT"); // lost one, rest still on the way
});

test("SKU suggestion and labels", () => {
  assert.equal(
    suggestSku({ brand: "Apple", name: "iPhone 16 Pro", storage: "256GB", color: "Black Titanium", condition: "NEW" }),
    "APPLE-IPHONE16PRO-256GB-BLAC-NEW",
  );
  assert.equal(
    suggestSku({ brand: "Samsung", name: "Samsung Galaxy S25", storage: "256GB", color: "Navy", condition: "USED" }),
    "SAMSU-GALAXYS25-256GB-NAVY-USED",
  );
  assert.equal(
    variantLabel("Galaxy S25", { ram: "12GB", storage: "256GB", color: "Navy", condition: "USED" }),
    "Galaxy S25 12GB/256GB Navy (Used)",
  );
});

test("money parsing", () => {
  assert.equal(parseMoneyToCents("1,299.5"), 129950);
  assert.equal(parseMoneyToCents("0.29"), 29);
  assert.equal(parseMoneyToCents("12.345"), null);
  assert.equal(parseMoneyToCents("abc"), null);
});

test("business timezone (Singapore)", () => {
  const instant = new Date("2026-11-10T17:30:00Z"); // 01:30 on 11 Nov in Singapore
  assert.equal(timeZoneOffsetMinutes(instant, "Asia/Singapore"), 480);
  assert.equal(startOfDay(instant, "Asia/Singapore").toISOString(), "2026-11-10T16:00:00.000Z");
  assert.equal(yearInTimeZone(new Date("2026-12-31T17:00:00Z"), "Asia/Singapore"), 2027);
  assert.equal(parseDateInput("2026-11-11", "Asia/Singapore")?.toISOString(), "2026-11-10T16:00:00.000Z");
});

test("password hashing", async () => {
  const hash = await hashPassword("s3cret-pass");
  assert.equal(await verifyPassword("s3cret-pass", hash), true);
  assert.equal(await verifyPassword("wrong-pass", hash), false);
});

test("session tokens are signed and expire", () => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-123";
  const payload: TenantSessionPayload = { k: "t", t: "demo", u: "user1", exp: Math.floor(Date.now() / 1000) + 60 };
  const token = signToken(payload);
  assert.deepEqual(verifyToken<TenantSessionPayload>(token), payload);
  assert.equal(verifyToken(token.slice(0, -2) + "xx"), null);
  const expired = signToken({ ...payload, exp: Math.floor(Date.now() / 1000) - 1 });
  assert.equal(verifyToken(expired), null);
});

test("roles: owner has everything; owner-only permissions never go to other roles", () => {
  assert.deepEqual(OWNER, OWNER_ACCESS);
  assert.equal(can(OWNER, "users.manage"), true);
  // a role saved with an owner-only key does not get it
  const sneaky = accessOf({ isOwner: false, permissions: ["pos.sell", "users.manage", "settings.manage", "not.a.permission"] });
  assert.deepEqual(sneaky.permissions, ["pos.sell"]);
  assert.equal(can(sneaky, "users.manage"), false);
  assert.equal(ASSIGNABLE_PERMISSIONS.includes("users.manage"), false);
  assert.equal(ASSIGNABLE_PERMISSIONS.includes("data.import"), true);
  // no role = nothing
  assert.equal(can(accessOf(null), "pos.sell"), false);
  // the starting roles keep the old fixed permissions
  assert.equal(can(MANAGER, "reports.view"), true);
  assert.equal(can(CASHIER, "reports.view"), false);
  assert.equal(can(MANAGER, "data.import"), false);
});

test("outlets: staff work only at their outlets; lists show only those", () => {
  const owner = { outletId: "hq", outletIds: null, outlets: [{ id: "hq", code: "HQ" }, { id: "orc", code: "ORC" }, { id: "tpy", code: "TPY" }] };
  const area = { outletId: "orc", outletIds: ["orc", "tpy"], outlets: [{ id: "orc", code: "ORC" }, { id: "tpy", code: "TPY" }] };
  const cashier = { outletId: "tpy", outletIds: ["tpy"], outlets: [{ id: "tpy", code: "TPY" }] };
  assert.equal(worksAt(owner, "tpy"), true);
  assert.equal(worksAt(area, "hq"), false);
  assert.equal(worksAt(area, "tpy"), true);
  assert.equal(worksAt(cashier, "orc"), false);
  // default: the current outlet
  assert.deepEqual(outletScope(area, undefined).filter, { outletId: "orc" });
  // "all" = every outlet the user works at; owners: no filter at all
  assert.deepEqual(outletScope(area, "all").filter, { outletIds: ["orc", "tpy"] });
  assert.deepEqual(outletScope(owner, "all").filter, {});
  assert.equal(allOutletsLabel(area), "All my outlets");
  // asking for an outlet you do not work at falls back to your current outlet
  assert.deepEqual(outletScope(area, "hq").filter, { outletId: "orc" });
  // one outlet: no choice, always that outlet
  const single = outletScope(cashier, "all", "all");
  assert.equal(single.choosable, false);
  assert.deepEqual(single.filter, { outletId: "tpy" });
  assert.deepEqual(outletCondition({ outletIds: ["orc", "tpy"] }), { in: ["orc", "tpy"] });
  assert.equal(outletCondition({}), undefined);
});

test("permissions", () => {
  assert.equal(can(CASHIER, "pos.sell"), true);
  assert.equal(can(CASHIER, "sales.refund"), false);
  assert.equal(can(MANAGER, "inventory.adjust"), true);
  assert.equal(can(MANAGER, "users.manage"), false);
  assert.equal(can(OWNER, "settings.manage"), true);
  assert.equal(can(CASHIER, "tradeins.create"), true);
  assert.equal(can(CASHIER, "tradeins.viewIdentity"), false);
  assert.equal(can(MANAGER, "tradeins.viewIdentity"), true);
});

// ───────────── per-company GST ─────────────

const PROFILE = {
  name: "Demo Phone Shop",
  registrationNo: "201912345K",
  taxRegistrationNo: "M90312345A",
  taxRateBps: 900,
  taxInclusive: true,
};

test("outlet tax: no company → business profile (single-company shops)", () => {
  assert.deepEqual(effectiveTax(PROFILE, null), {
    legalName: null,
    registrationNo: "201912345K",
    taxRegistrationNo: "M90312345A",
    gstRegistered: true,
    taxRateBps: 900,
    taxInclusive: true,
  });
  assert.equal(effectiveTax({ ...PROFILE, taxRateBps: 0, taxRegistrationNo: null }, null).gstRegistered, false);
});

test("outlet tax: GST-registered company uses the profile rate and its own numbers", () => {
  const tax = effectiveTax(PROFILE, { name: "MR Trading Pte Ltd", registrationNo: "202011111A", gstRegistered: true, taxRegistrationNo: "M91111111B" });
  assert.equal(tax.legalName, "MR Trading Pte Ltd");
  assert.equal(tax.registrationNo, "202011111A");
  assert.equal(tax.taxRegistrationNo, "M91111111B");
  assert.equal(tax.taxRateBps, 900);
});

test("outlet tax: non-registered company charges no GST and prints no GST reg no.", () => {
  const tax = effectiveTax(PROFILE, { name: "MR Retail Pte Ltd", registrationNo: "202022222C", gstRegistered: false, taxRegistrationNo: "M9STALE" });
  assert.equal(tax.gstRegistered, false);
  assert.equal(tax.taxRateBps, 0);
  assert.equal(tax.taxRegistrationNo, null);
  // no GST at all: the price is the total
  const totals = priceLines([{ quantity: 1, unitPriceCents: 109000, discountCents: 0 }], tax.taxRateBps, tax.taxInclusive);
  assert.equal(totals.taxCents, 0);
  assert.equal(totals.totalCents, 109000);
});

// ───────────── trade-ins ─────────────

test("trade-in seller ID: NRIC / FIN format, passports, masking", () => {
  assert.equal(normalizeSellerId("NRIC", " s1234567a "), "S1234567A");
  assert.equal(normalizeSellerId("FIN", "G-1234567-X"), "G1234567X");
  assert.throws(() => normalizeSellerId("NRIC", "1234567A"), /S1234567A/);
  assert.throws(() => normalizeSellerId("FIN", "S123456A"));
  assert.equal(normalizeSellerId("PASSPORT", "e1234567x"), "E1234567X");
  assert.throws(() => normalizeSellerId("PASSPORT", "AB"), /4–20/);
  assert.equal(maskIdNumber("S1234567A"), "•••••567A");
  assert.equal(maskIdNumber("AB12"), "AB12");
  assert.equal(maskIdNumber(null), null);
});

test("trade-in checklist and totals", () => {
  assert.equal(missingRequiredChecks({}).length, 1, "account sign-out is required");
  assert.deepEqual(missingRequiredChecks({ accountRemoved: true }), []);
  assert.deepEqual(failedChecks({ accountRemoved: true, screenOk: false, camerasOk: true }), [
    "Screen and touch OK (no cracks, lines or dead spots)",
  ]);
  assert.deepEqual(failedChecks(null), []);
  assert.equal(tradeInTotal([{ priceCents: 30000 }, { priceCents: 12550 }]), 42550);
  assert.equal(tradeInTotal([]), 0);
  assert.match(sellerDeclaration("Demo Phone Shop"), /lawful owner.*Demo Phone Shop/s);
});

test("trade-in as part payment: GST stays on the full sale price", () => {
  // $1,090 phone, $300 trade-in: GST is 9/109 of $1,090, the customer pays $790
  const totals = priceLines([{ quantity: 1, unitPriceCents: 109000, discountCents: 0 }], 900, true);
  assert.equal(totals.taxCents, 9000);
  const credit = tradeInTotal([{ priceCents: 30000 }]);
  const due = totals.totalCents - credit;
  assert.equal(due, 79000);
  const allocation = allocatePayments(due, [{ paymentMethodId: "cash", methodName: "Cash", isCash: true, amountCents: 80000, reference: null }]);
  assert.equal(allocation.changeCents, 1000);
  // Sale.paidCents = tendered + trade-in credit; minus the change it equals the sale total
  assert.equal(allocation.paidCents + credit - allocation.changeCents, totals.totalCents);
});

// ───────────── receipts, e-receipt email, WhatsApp ─────────────

function sampleReceipt(overrides: Partial<ReceiptData> = {}): ReceiptData {
  const header = buildReceiptHeader({
    profile: {
      name: "Demo Phone Shop <Pte Ltd>",
      registrationNo: "201912345K",
      taxRegistrationNo: "M90312345A",
      address: "1 Orchard Road",
      phone: "6000 0000",
      email: "shop@example.com",
      receiptFooter: "7-day exchange\nWarranty by manufacturer",
    },
    outlet: { code: "ORC", name: "Orchard", address: "Orchard Road #01-01", phone: "6000 0001" },
    cashierName: "Cathy",
  });
  return {
    saleId: "s1",
    number: "ORC-2026-000123",
    createdAt: "2026-11-20T07:30:00.000Z",
    status: "COMPLETED",
    header,
    headerSnapshot: true,
    currency: "SGD",
    taxName: "GST",
    taxRateBps: 900,
    taxInclusive: true,
    customer: { name: "Jason", phone: "+6591234567", email: "jason@example.com" },
    items: [
      {
        description: "iPhone 16 Pro 256GB Black",
        imei: "359900000005007",
        quantity: 1,
        unitPriceCents: 174900,
        discountCents: 5000,
        totalCents: 169900,
        warrantyUntil: "2027-11-19T16:00:00.000Z",
      },
      { description: "Screen protector", imei: null, quantity: 2, unitPriceCents: 2500, discountCents: 0, totalCents: 5000, warrantyUntil: null },
    ],
    exchange: null,
    subtotalCents: 174900,
    discountCents: 5000,
    taxCents: 14441,
    totalCents: 174900,
    changeCents: 100,
    refundedCents: 0,
    payments: [{ methodName: "NETS", amountCents: 174900, tenderedCents: null }],
    printCount: 0,
    ...overrides,
  };
}

test("receipt header: outlet company's legal name and GST no.", () => {
  const base = sampleReceipt().header;
  assert.equal(base.legalName, null);
  const profile = {
    name: "Demo Phone Shop",
    registrationNo: "201912345K",
    taxRegistrationNo: "M90312345A",
    address: null,
    phone: null,
    email: null,
    receiptFooter: null,
  };
  const outlet = { code: "JUR", name: "Jurong", address: null, phone: null };
  const withCompany = buildReceiptHeader({
    profile,
    outlet,
    cashierName: "Cathy",
    legal: { legalName: "MR Retail Pte Ltd", registrationNo: "202022222C", taxRegistrationNo: null },
  });
  assert.equal(withCompany.businessName, "Demo Phone Shop");
  assert.equal(withCompany.legalName, "MR Retail Pte Ltd");
  assert.equal(withCompany.registrationNo, "202022222C");
  assert.equal(withCompany.taxRegistrationNo, null);
  // same name as the brand → not printed twice
  const sameName = buildReceiptHeader({
    profile,
    outlet,
    cashierName: "Cathy",
    legal: { legalName: "Demo Phone Shop", registrationNo: "201912345K", taxRegistrationNo: "M90312345A" },
  });
  assert.equal(sameName.legalName, null);
  assert.deepEqual(parseReceiptHeader(JSON.parse(JSON.stringify(withCompany))), withCompany);
});

test("receipt header snapshot: stored JSON round-trips, old sales have none", () => {
  const header = sampleReceipt().header;
  assert.deepEqual(parseReceiptHeader(JSON.parse(JSON.stringify(header))), header);
  assert.equal(parseReceiptHeader(null), null);
  assert.equal(parseReceiptHeader({}), null);
  assert.equal(parseReceiptHeader("x"), null);
  assert.equal(formatTaxRate(900), "9");
  assert.equal(formatTaxRate(850), "8.5");
  assert.equal(maskPhone("+65 9123 4567"), "••••4567");
});

test("WhatsApp receipt text and link", () => {
  const link = "https://pos.example.com/r/demo/abc";
  const text = receiptText(sampleReceipt(), { link });
  assert.match(text, /ORC-2026-000123/);
  assert.match(text, /IMEI\/SN: 359900000005007/);
  assert.match(text, /Warranty until 20 Nov 2027/);
  assert.match(text, /Total: \$1,749\.00/);
  assert.ok(text.includes(link));
  const exchanged = receiptText(
    sampleReceipt({
      exchange: {
        refundNumber: "RF-2026-00012",
        fromSaleNumber: "ORC-2026-000100",
        items: [{ description: "iPhone 15 128GB", imei: "359900000000123", quantity: 1 }],
        creditCents: 180000,
        paidBackCents: 5100,
        paidBackMethod: "Cash",
      },
    }),
  );
  assert.match(exchanged, /Exchange: brought back iPhone 15 128GB \(359900000000123\) from ORC-2026-000100 — \$1,800\.00/);
  assert.match(exchanged, /Paid back to you \(Cash\): \$51\.00/);
  assert.equal(whatsappNumber("9123 4567"), "6591234567");
  assert.equal(whatsappNumber("+65 9123 4567"), "6591234567");
  assert.equal(whatsappNumber("0065 9123 4567"), "6591234567");
  assert.equal(whatsappNumber("+60 12-345 6789", "65"), "60123456789");
  assert.equal(whatsappNumber("123"), null);
  assert.equal(whatsappNumber(null), null);
  assert.equal(whatsappLink("Hi & bye", "6591234567"), "https://wa.me/6591234567?text=Hi%20%26%20bye");
  assert.equal(whatsappLink("Hi", null), "https://wa.me/?text=Hi");
});

test("e-receipt email: escaped HTML, IMEI, totals, link", () => {
  const receipt = sampleReceipt();
  const html = receiptEmailHtml(receipt, { link: "https://pos.example.com/r/demo/abc?x=1&y=2" });
  assert.ok(html.includes("Demo Phone Shop &lt;Pte Ltd&gt;"));
  assert.ok(!html.includes("<Pte Ltd>"));
  assert.ok(html.includes("359900000005007"));
  assert.ok(html.includes("$1,749.00"));
  assert.ok(html.includes("GST Reg No: M90312345A"));
  assert.ok(html.includes("https://pos.example.com/r/demo/abc?x=1&amp;y=2"));
  assert.ok(html.includes("7-day exchange<br>Warranty by manufacturer"));
  assert.ok(html.includes("••••4567"));
  assert.ok(!html.includes("91234567"));
  assert.equal(receiptEmailSubject(receipt), "Your tax invoice from Demo Phone Shop <Pte Ltd> — ORC-2026-000123");
  const text = receiptEmailText(receipt);
  assert.match(text, /TOTAL: \$1,749\.00/);
  assert.match(text, /Incl\. GST 9%: \$144\.41/);
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});

test("email address helpers", () => {
  assert.equal(isValidEmail("jason@example.com"), true);
  assert.equal(isValidEmail("owner@example.com"), true);
  assert.equal(isValidEmail("jason@example"), false);
  assert.equal(isValidEmail("jason example.com"), false);
  assert.equal(normalizeEmail("  Jason@Example.COM "), "Jason@example.com");
});

// ───────────── cash drawer ─────────────

test("cash drawer: expected cash = opening + cash sales − refunds − buy-backs + cash in − cash out", () => {
  const expected = expectedCash({
    openingCents: 20000,
    cashSalesCents: 39000, // $300 + $90 cash (change already taken off)
    cashRefundsCents: 3500,
    cashPayoutsCents: 15000,
    cashDepositsCents: 30000,
    cashDepositRefundsCents: 10000,
    cashInvoicePaymentsCents: 7000,
    cashInCents: 5000,
    cashOutCents: 1250,
  });
  assert.equal(expected, 20000 + 39000 - 3500 - 15000 + 30000 - 10000 + 7000 + 5000 - 1250);
  assert.equal(expected, 71250);
});

test("cash drawer: counting notes and coins", () => {
  assert.deepEqual(denominationsFor("sgd").slice(0, 3), [10000, 5000, 1000]);
  assert.deepEqual(denominationsFor("XYZ"), [], "unknown currency → enter the total");
  assert.equal(denominationTotal({ "10000": 2, "5000": 1, "200": 3, "10": 7 }), 20000 + 5000 + 600 + 70);
  assert.equal(denominationTotal({ "10000": 0, "500": -2, abc: 3, "1000": 1.9 }), 1000, "ignores empty / bad rows, whole pieces only");
  assert.equal(denominationLabel(5000, "SGD"), "$50");
  assert.equal(denominationLabel(50, "SGD"), "50¢");
  assert.equal(denominationLabel(1000, "MYR"), "RM10");
});

test("cash drawer: over / short labels and categories", () => {
  const fmt = (c: number) => `$${(c / 100).toFixed(2)}`;
  assert.equal(differenceLabel(0, fmt), "Balanced");
  assert.equal(differenceLabel(500, fmt), "Over $5.00");
  assert.equal(differenceLabel(-1230, fmt), "Short $12.30");
  assert.equal(isCategoryFor("CASH_OUT", "BANK_DEPOSIT"), true);
  assert.equal(isCategoryFor("CASH_IN", "BANK_DEPOSIT"), false);
  assert.equal(isCategoryFor("CASH_IN", "FLOAT_TOP_UP"), true);
});

test("cash drawer permissions: everyone operates, only management sees the expected cash", () => {
  assert.equal(can(CASHIER, "cash.operate"), true);
  assert.equal(can(CASHIER, "cash.viewExpected"), false);
  assert.equal(can(MANAGER, "cash.viewExpected"), true);
});

// ───────────── customer orders (deposits) ─────────────

test("deposits: GST share of a part payment, net deposit, overdue days", () => {
  // $300 deposit at 9% GST (inclusive): 300 × 9/109 = 24.77
  assert.equal(depositTax(30000, 900), 2477);
  assert.equal(depositTax(30000, 0), 0, "outlet of a company without GST");
  assert.equal(depositTax(0, 900), 0);
  assert.equal(
    netDeposit([
      { kind: "DEPOSIT", amountCents: 30000 },
      { kind: "DEPOSIT", amountCents: 20000 },
      { kind: "REFUND", amountCents: 10000 },
    ]),
    40000,
  );
  const now = new Date("2026-12-10T12:00:00Z");
  assert.equal(overdueDays("2026-12-07T16:00:00Z", now), 2);
  assert.equal(overdueDays("2026-12-12T16:00:00Z", now), 0);
  assert.equal(overdueDays(null, now), 0);
});


// ───────────── repair jobs ─────────────

test("repairs: status flow — collected / cancelled only through their own actions", () => {
  assert.equal(canMoveRepair("RECEIVED", "QUOTED"), true);
  assert.equal(canMoveRepair("QUOTED", "IN_PROGRESS"), true, "customer approved");
  assert.equal(canMoveRepair("IN_PROGRESS", "WAITING_PARTS"), true);
  assert.equal(canMoveRepair("WAITING_PARTS", "IN_PROGRESS"), true, "parts arrived");
  assert.equal(canMoveRepair("IN_PROGRESS", "SENT_OUT"), true);
  assert.equal(canMoveRepair("SENT_OUT", "READY"), true, "back from the outside repairer");
  assert.equal(canMoveRepair("READY", "IN_PROGRESS"), true, "reopen");
  assert.equal(canMoveRepair("SENT_OUT", "QUOTED"), false);
  for (const from of Object.keys(REPAIR_TRANSITIONS) as RepairStatusValue[]) {
    assert.equal(REPAIR_TRANSITIONS[from].includes("COLLECTED"), false, `${from} → COLLECTED goes through the POS / hand back`);
    assert.equal(REPAIR_TRANSITIONS[from].includes("CANCELLED"), false, `${from} → CANCELLED goes through cancel`);
  }
  assert.deepEqual(REPAIR_TRANSITIONS.COLLECTED, []);
  assert.deepEqual(REPAIR_TRANSITIONS.CANCELLED, []);
  assert.equal(REPAIR_ACTIVE.includes("READY"), true);
  assert.equal(REPAIR_ACTIVE.includes("COLLECTED"), false);
});

test("repairs: charge, cost (parts + outside repairer) and profit", () => {
  const lines = [
    { quantity: 1, priceCents: 8000, costCents: 0 }, // labour
    { quantity: 1, priceCents: 12000, costCents: 6500 }, // screen from stock
    { quantity: 2, priceCents: 500, costCents: 100 }, // screws bought
  ];
  // outlet without GST: profit = charge − cost
  assert.deepEqual(repairTotals(lines, 0), { chargeCents: 21000, payCents: 21000, taxCents: 0, costCents: 6700, profitCents: 14300 });
  assert.deepEqual(repairTotals(lines, 3000), { chargeCents: 21000, payCents: 21000, taxCents: 0, costCents: 9700, profitCents: 11300 });
  // GST 9% included: $210 contains $17.34 GST → profit = 192.66 − 97.00
  assert.deepEqual(repairTotals(lines, 3000, { taxRateBps: 900, taxInclusive: true }), {
    chargeCents: 21000,
    payCents: 21000,
    taxCents: 1734,
    costCents: 9700,
    profitCents: 9566,
  });
  // tax added on top: the customer pays 210 + 18.90
  assert.equal(repairTotals(lines, 0, { taxRateBps: 900, taxInclusive: false }).payCents, 22890);
  assert.deepEqual(repairTotals([], 0), { chargeCents: 0, payCents: 0, taxCents: 0, costCents: 0, profitCents: 0 });
});

test("repairs: sale line text, condition JSON, WhatsApp messages", () => {
  const job = { number: "RJ-2026-00001", device: "iPhone 13", outcome: "REPAIRED" as const, warrantyDays: 90, lines: [{ description: "Screen replacement" }] };
  assert.equal(repairLineDescription(job), "Repair RJ-2026-00001 · iPhone 13 — Screen replacement · 90-day warranty");
  assert.equal(
    repairLineDescription({ ...job, outcome: "NOT_REPAIRED", lines: [{ description: "Inspection fee" }] }),
    "Repair RJ-2026-00001 · iPhone 13 — Inspection fee (not repaired)",
  );
  assert.ok(repairLineDescription({ ...job, lines: [{ description: "x".repeat(400) }] }).length <= 300);
  assert.deepEqual(readRepairCondition({ powersOn: "YES", screenCracked: "NO", bogus: "YES", waterDamage: "MAYBE" }), { powersOn: "YES", screenCracked: "NO" });
  assert.deepEqual(readRepairCondition(null), {});
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  const shop = { name: "Demo Phone Shop", outlet: "Bugis" };
  assert.match(repairMessage("quote", { ...job, chargeCents: 21000 }, shop, money), /quote is \$210\.00/);
  assert.match(repairMessage("ready", { ...job, chargeCents: 21000 }, shop, money), /repaired and ready for collection\. Amount: \$210\.00/);
  assert.doesNotMatch(repairMessage("ready", { ...job, outcome: "NOT_REPAIRED", chargeCents: 0 }, shop, money), /Amount/);
  assert.equal(daysSince("2026-12-01T00:00:00Z", new Date("2026-12-04T01:00:00Z")), 3);
});

test("repair permissions: all staff take in repairs; cost and cancel are for managers", () => {
  assert.equal(can(CASHIER, "repairs.manage"), true);
  assert.equal(can(CASHIER, "repairs.viewCost"), false);
  assert.equal(can(CASHIER, "repairs.cancel"), false);
  assert.equal(can(MANAGER, "repairs.cancel"), true);
});

test("orders with several items: total, list summary, ready", () => {
  const items = [
    { description: "iPhone 16 Pro 256GB Black Titanium", quantity: 1, unitPriceCents: 174900 },
    { description: "Clear case", quantity: 2, unitPriceCents: 2500 },
  ];
  assert.equal(orderTotal(items), 179900);
  assert.equal(orderSummary(items), "iPhone 16 Pro 256GB Black Titanium + 1 more");
  assert.equal(orderSummary([items[1]]), "Clear case × 2");
  assert.equal(orderSummary([]), "—");
  assert.ok(orderSummary([{ description: "x".repeat(400), quantity: 1 }]).length <= 300);
  // a phone is ready when its IMEI is reserved; a quantity product when it is set aside from stock
  assert.equal(orderItemReady({ serialized: true, stockUnitId: "u1", quantity: 1, reservedQuantity: 0 }), true);
  assert.equal(orderItemReady({ serialized: true, stockUnitId: null, quantity: 1, reservedQuantity: 0 }), false);
  assert.equal(orderItemReady({ serialized: false, stockUnitId: null, quantity: 2, reservedQuantity: 2 }), true);
  assert.equal(orderItemReady({ serialized: false, stockUnitId: null, quantity: 2, reservedQuantity: 0 }), false);
});

test("reservations and pre-orders live on separate pages", () => {
  assert.equal(orderHref("RESERVE", "abc"), "/reservations/abc");
  assert.equal(orderHref("PREORDER", "abc"), "/pre-orders/abc");
});

test("brands / categories: one name, whatever the capitals or spaces", () => {
  assert.equal(normalizeCatalogName("  Apple   Inc "), "Apple Inc");
  assert.equal(sameCatalogName("Apple", "apple "), true);
  assert.equal(sameCatalogName("APPLE  1", "Apple 1"), true);
  assert.equal(sameCatalogName("Apple", "Aple"), false);
  assert.equal(sameCatalogName(null, ""), true);
});

test("tenants:sync: a new unique constraint is confirmed automatically, real data loss is not", async () => {
  const { dataLossWarnings, onlyHarmlessWarnings } = await import("../src/modules/tenant/push-warnings");
  const unique = [
    "prisma db push --config prisma.tenant.config.ts failed:",
    "⚠️  There might be data loss when applying the changes:",
    "",
    "  • A unique constraint covering the columns `[username]` on the table `User` will be added. If there are existing duplicate values, this will fail.",
    "",
    "Error: Use the --accept-data-loss flag to ignore the data loss warnings like prisma db push --accept-data-loss",
  ].join("\n");
  assert.equal(dataLossWarnings(unique)?.length, 1);
  assert.equal(onlyHarmlessWarnings(dataLossWarnings(unique)), true);
  const dropped = unique.replace(
    "  • A unique constraint",
    "  • You are about to drop the column `role` on the `User` table, which still contains 3 non-null values.\n  • A unique constraint",
  );
  assert.equal(onlyHarmlessWarnings(dataLossWarnings(dropped)), false);
  assert.equal(dataLossWarnings("prisma db push failed: P1001 Can't reach database server"), null);
  assert.equal(onlyHarmlessWarnings(dataLossWarnings("Use the --accept-data-loss flag")), false);
});

test("expenses: receipt photos are recognised by their bytes, not by what the browser says", () => {
  assert.equal(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0])), "image/jpeg");
  assert.equal(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "image/png");
  assert.equal(detectImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(detectImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(detectImageType(new TextEncoder().encode("GIF89a")), null);
  assert.equal(detectImageType(new Uint8Array([])), null);
  assert.equal(categoryKey("  Delivery /   Lalamove "), categoryKey("delivery / lalamove"));
});

test("expenses: shop expenses are no longer a plain cash out, but old rows keep their labels", () => {
  assert.ok(!CASH_OUT_CATEGORIES.some((c) => (c.value as string) === "EXPENSE" || (c.value as string) === "DELIVERY"));
  assert.equal(CASH_CATEGORY_LABELS.DELIVERY, "Delivery / transport");
  assert.equal(CASH_CATEGORY_LABELS.EXPENSE, "Expense");
  assert.equal(CASH_CATEGORY_LABELS.EXPENSE_VOIDED, "Expense voided (cash back)");
});

test("new permissions reach existing roles through a similar permission", () => {
  const byKey = new Map(NEW_PERMISSIONS.map((n) => [n.permission, n.like]));
  assert.equal(byKey.get("expenses.record"), "cash.operate");
  assert.equal(byKey.get("expenses.manage"), "cash.viewExpected");
  const cashier = DEFAULT_ROLES.find((r) => r.name === "Cashier")!;
  const manager = DEFAULT_ROLES.find((r) => r.name === "Manager")!;
  assert.ok(cashier.permissions.includes("expenses.record") && !cashier.permissions.includes("expenses.manage"));
  assert.ok(manager.permissions.includes("expenses.record") && manager.permissions.includes("expenses.manage"));
});

test("settlement: difference of the totals entered (blank = not counted)", () => {
  assert.equal(settlementDifference([]), 0);
  assert.equal(
    settlementDifference([
      { expectedCents: 2900, reportedCents: 2900 },
      { expectedCents: 2900, reportedCents: 2800 },
      { expectedCents: 500, reportedCents: null },
    ]),
    -100,
  );
});
