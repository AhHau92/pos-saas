/**
 * About a month of shop activity for the DEMO shop, so the dashboard, reports (incl. "By type"), lists and stock
 * history have something to show: deliveries, sales at every outlet (new / refurbished / used phones, accessories,
 * services) credited to the outlet's salespeople, buy-backs, repairs (collected and still open), a few refunds and
 * warranty exchanges (a faulty accessory swapped for a new one), supplier returns (a DOA phone replaced, faulty
 * accessories credited, one still waiting), shop expenses (PayNow / card), phone deliveries that came before the
 * supplier's invoice (costs entered later; the last one still waiting) and an open reservation and pre-order today.
 *
 * Every document is made through the module services, so stock, ledger, IMEI history and documents stay consistent
 * (`npm run inventory:check` passes). Then — demo tool only, real code never does this — the dates of what was just
 * made are moved into the past (its own documents, their ledger rows and unit history), and the running "Balance" of
 * the stock movements is recounted in date order.
 *
 * It sells only the stock it delivered itself (your own test stock and documents are not touched), and takes card /
 * NETS / PayNow only, so no cash drawer count changes.
 */
import { can, type Permission } from "@/lib/auth/permissions";
import type { TenantDb } from "@/lib/db/tenant";
import type { ServiceContext } from "@/lib/service-context";
import { REPAIR_SERVICE_SKU } from "@/lib/system-skus";
import { addDays, startOfDay, toDateInputValue } from "@/lib/time";
import { getOutletTax } from "@/modules/outlets";
import { createProduct } from "@/modules/products";
import {
  createPurchaseOrder,
  createSupplier,
  createSupplierReturn,
  enterInvoiceCosts,
  receivePurchaseOrder,
  settleSupplierReturn,
} from "@/modules/purchasing";
import {
  addRepairLine,
  changeRepairStatus,
  checkout,
  refundAmountForLine,
  warrantyUntil,
  createInvoice,
  receiveCustomerPayment,
  saveCompanyCustomer,
  closeCashDrawer,
  settlementLinesFor,
  createBuyBack,
  createOrder,
  createRepairJob,
  listPaymentMethods,
  openCashDrawer,
  priceLines,
  refundSale,
  type PaymentMethodDTO,
} from "@/modules/sales";
import { createExpense, ensureExpenseCategories, listExpenseCategories } from "@/modules/expenses";
import { getBusinessProfile } from "@/modules/settings";
import { loadUserAccess, type UserAccess } from "@/modules/users";
import { demoImei } from "./demo-imei";

/** Written on every demo sale, purchase order and buy-back (and used to see that the activity was added). */
export const DEMO_ACTIVITY_NOTE = "Demo activity";

/** Made-up customers. The numbers start with 0000 — not real numbers, so nobody gets a WhatsApp by mistake. */
const CUSTOMERS = [
  "Tan Wei Ming",
  "Nur Aisyah",
  "Lim Jia Hui",
  "Rajesh Kumar",
  "Chen Xiao Ling",
  "Muhammad Faiz",
  "Wong Kai Xin",
  "Priya Nair",
  "Lee Jun Jie",
  "Siti Rahmah",
  "Ng Hui Min",
  "Daniel Teo",
  "Goh Mei Ling",
  "Arun Pillai",
  "Koh Zhi Hao",
  "Farah Hassan",
  "Jonathan Ong",
  "Yeo Shu Fen",
].map((name, i) => ({ name, phone: `+65 0000 ${1101 + i}` }));

const REPAIR_DEVICES = ["iPhone 11", "iPhone 12", "iPhone 13 Pro", "iPhone 14", "Galaxy S22", "Galaxy A54", "Redmi Note 12", "Pixel 7", "iPad (9th gen)"];

/** Typical jobs: price ranges in dollars (incl. GST where charged) */
const REPAIR_JOBS: {
  problem: string;
  labour: string;
  labourDollars: [number, number];
  part: { name: string; dollars: [number, number] } | null;
  screenCracked: boolean;
}[] = [
  { problem: "Screen cracked after a drop, touch still works", labour: "Screen replacement", labourDollars: [30, 50], part: { name: "Display assembly", dollars: [90, 220] }, screenCracked: true },
  { problem: "Battery drains fast, shuts down at 20%", labour: "Battery replacement", labourDollars: [20, 30], part: { name: "Battery", dollars: [40, 70] }, screenCracked: false },
  { problem: "Not charging unless the cable is held at an angle", labour: "Charging port repair", labourDollars: [25, 40], part: { name: "Charging port flex", dollars: [25, 45] }, screenCracked: false },
  { problem: "Back glass cracked", labour: "Back glass replacement", labourDollars: [40, 60], part: { name: "Back glass", dollars: [30, 60] }, screenCracked: false },
  { problem: "Caller cannot be heard during calls", labour: "Earpiece replacement", labourDollars: [25, 35], part: { name: "Earpiece speaker", dollars: [20, 35] }, screenCracked: false },
  { problem: "Phone is slow — wants a data backup and reset", labour: "Software check and data backup", labourDollars: [30, 60], part: null, screenCracked: false },
];

/** Small seeded random generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type PhoneKind = "NEW" | "REFURBISHED" | "USED";
/** A phone this run put into stock and has not sold yet */
type OwnUnit = { id: string; imei: string; variantId: string; outletId: string; kind: PhoneKind; priceCents: number };
type SaleLine = { variantId: string; stockUnitId?: string; quantity: number; unitPriceCents: number; discountCents?: number };
type PlannedEvent = { at: Date; run: (at: Date) => Promise<void> };
type LedgerRef = "GOODS_RECEIPT" | "SALE" | "REFUND" | "TRADE_IN" | "SUPPLIER_RETURN" | "ADJUSTMENT";

export type DemoActivitySummary = {
  from: string;
  to: string;
  outlets: string[];
  addedProducts: string[];
  deliveries: number;
  sales: number;
  salesCents: number;
  buyBacks: number;
  repairs: number;
  repairsCollected: number;
  refunds: number;
  exchanges: number;
  supplierReturns: number;
  expenses: number;
  expensesCents: number;
  invoices: string[];
  orders: string[];
  /** Goods received before the supplier's invoice (cost 0): invoice costs entered later / still waiting (GRN numbers) */
  invoiceCostsEntered: string[];
  waitingForInvoice: string[];
};

export async function addDemoActivity(
  db: TenantDb,
  options: { days: number; log: (line: string) => void },
): Promise<DemoActivitySummary> {
  const { days, log } = options;
  const random = seeded(20261201 + (await db.sale.count()));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const chance = (p: number) => random() < p;
  const roundTo = (cents: number, step: number) => Math.max(step, Math.round(cents / step) * step);

  // ───────────── who, where, how they pay ─────────────
  // staff with their roles and outlets: each document is made by someone who works at that outlet and may do it
  const people = await db.user.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const staff = (await Promise.all(people.map((u) => loadUserAccess(db, u.id)))).filter((s): s is UserAccess => s !== null);
  const owner = staff.find((s) => s.access.owner);
  if (!owner) throw new Error("This shop has no active owner user");
  const outlets = await db.outlet.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  if (outlets.length === 0) throw new Error("This shop has no active outlet");
  const ctxFor = (outletId: string, person: UserAccess = owner): ServiceContext => ({
    db,
    userId: person.user.id,
    access: person.access,
    outletId,
    outletIds: person.outletIds,
  });
  /** Someone who works at the outlet and may do this — mostly the outlet's own staff, sometimes the owner */
  const staffAt = (outletId: string, permission: Permission = "pos.sell"): UserAccess => {
    const here = staff.filter((s) => (s.outletIds === null || s.outletIds.includes(outletId)) && can(s.access, permission));
    const own = here.filter((s) => !s.access.owner);
    return pick(own.length > 0 && chance(0.85) ? own : here.length > 0 ? here : [owner]);
  };
  /** "Sold by": mostly the cashier; now and then a colleague at the same outlet made the sale */
  const salespersonFor = (outletId: string, cashier: UserAccess): string => {
    const colleagues = staff.filter((s) => !s.access.owner && s.user.id !== cashier.user.id && s.outletIds?.includes(outletId));
    return colleagues.length > 0 && chance(0.3) ? pick(colleagues).user.id : cashier.user.id;
  };

  const methods = (await listPaymentMethods(db)).filter((m) => !m.isCash);
  if (methods.length === 0) throw new Error("Add a non-cash payment method first (Settings → Payment methods), e.g. NETS or PayNow");
  const methodNamed = (pattern: RegExp) => methods.find((m) => pattern.test(m.name));
  const payNow = methodNamed(/paynow/i) ?? methods[0];
  const tenderFor = (phone: boolean): PaymentMethodDTO => {
    const weights: [RegExp, number][] = phone
      ? [[/card/i, 5], [/paynow/i, 3], [/nets/i, 2], [/atome|bnpl/i, 1]]
      : [[/nets/i, 4], [/card/i, 3], [/paynow/i, 3], [/wallet/i, 1]];
    const pool = weights.flatMap(([pattern, weight]) => {
      const method = methodNamed(pattern);
      return method ? Array.from({ length: weight }, () => method) : [];
    });
    return pick(pool.length > 0 ? pool : methods);
  };

  const profile = await getBusinessProfile(db);
  const taxOf = new Map<string, { taxRateBps: number; taxInclusive: boolean }>();
  for (const outlet of outlets) taxOf.set(outlet.id, await getOutletTax(db, outlet.id, profile));
  const totalOf = (outletId: string, lines: SaleLine[]) => {
    const tax = taxOf.get(outletId)!;
    const priced = lines.map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents ?? 0 }));
    return priceLines(priced, tax.taxRateBps, tax.taxInclusive).totalCents;
  };

  const summary: DemoActivitySummary = {
    from: "",
    to: "",
    outlets: outlets.map((o) => o.code),
    addedProducts: [],
    deliveries: 0,
    sales: 0,
    salesCents: 0,
    buyBacks: 0,
    repairs: 0,
    repairsCollected: 0,
    refunds: 0,
    exchanges: 0,
    supplierReturns: 0,
    expenses: 0,
    expensesCents: 0,
    invoices: [],
    invoiceCostsEntered: [],
    waitingForInvoice: [],
    orders: [],
  };

  // ───────────── what is sold ─────────────
  // a refurbished model, so every row of "Sales by type" has something (only when the shop has none)
  const refurbishedCount = await db.productVariant.count({
    where: { condition: "REFURBISHED", isActive: true, product: { type: "SERIALIZED", isActive: true } },
  });
  const refurbSku = "APL-IP14-128-MID-R";
  if (refurbishedCount === 0 && !(await db.productVariant.findUnique({ where: { sku: refurbSku } }))) {
    // same brand / category as an iPhone already in the shop (they may have been renamed), else by name
    const iphone = await db.product.findFirst({ where: { type: "SERIALIZED", name: { startsWith: "iPhone" } }, orderBy: { createdAt: "asc" } });
    await createProduct(ctxFor(outlets[0].id), {
      name: "iPhone 14",
      type: "SERIALIZED",
      ...(iphone ? { brandId: iphone.brandId, categoryId: iphone.categoryId } : { brandName: "Apple", categoryName: "Smartphone" }),
      variants: [{ sku: refurbSku, color: "Midnight", storage: "128GB", condition: "REFURBISHED", priceCents: 79900, costCents: 0 }],
    });
    summary.addedProducts.push(`iPhone 14 128GB Midnight, refurbished (${refurbSku})`);
  }

  const variants = await db.productVariant.findMany({
    where: { isActive: true, priceCents: { gt: 0 }, product: { isActive: true, isSystem: false } },
    include: { product: true },
    orderBy: { sku: "asc" },
  });
  const phones = variants.filter((v) => v.product.type === "SERIALIZED");
  const newPhones = phones.filter((v) => v.condition === "NEW").slice(0, 8);
  const refurbished = phones.filter((v) => v.condition === "REFURBISHED").slice(0, 3);
  const usedModels = phones.filter((v) => v.condition === "USED").slice(0, 4);
  const accessories = variants.filter((v) => v.product.type === "NON_SERIALIZED").slice(0, 10);
  const accessoryIds = accessories.map((v) => v.id);
  const services = variants.filter((v) => v.product.type === "SERVICE").slice(0, 3);
  if (newPhones.length === 0 || accessories.length === 0) {
    throw new Error("The shop needs at least one new phone (tracked by IMEI) and one accessory — run npm run setup, or add products first");
  }
  const costOf = (v: { costCents: number; priceCents: number }, share: number) => (v.costCents > 0 ? v.costCents : roundTo(v.priceCents * share, 100));

  // IMEIs nobody has used yet
  const takenImeis = new Set((await db.stockUnit.findMany({ where: { imei: { not: null } }, select: { imei: true } })).map((u) => u.imei ?? ""));
  let imeiSeq = 100000 + between(0, 8000) * 100;
  const nextImei = () => {
    let imei = demoImei(imeiSeq++);
    while (takenImeis.has(imei)) imei = demoImei(imeiSeq++);
    takenImeis.add(imei);
    return imei;
  };

  // ───────────── dates ─────────────
  const now = new Date();
  const firstDay = addDays(startOfDay(now), -(days - 1));
  const lastIndex = days - 1;
  const dayAt = (index: number) => addDays(firstDay, index);
  summary.from = toDateInputValue(firstDay);
  summary.to = toDateInputValue(now);
  /** A moment on that day between `from` and `to` (minutes after midnight) — never in the future */
  const timeOn = (index: number, from = 630, to = 1260) => {
    const at = new Date(dayAt(index).getTime() + between(from, to) * 60_000 + between(0, 59) * 1000);
    return at.getTime() < now.getTime() ? at : new Date(now.getTime() - between(2, 40) * 60_000);
  };
  const isWeekend = (index: number) => {
    const [y, m, d] = toDateInputValue(dayAt(index)).split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return weekday === 0 || weekday === 6;
  };

  // ───────────── moving what was just made into the past ─────────────
  const moveLedger = async (refType: LedgerRef, refId: string, at: Date) => {
    await db.inventoryMovement.updateMany({ where: { refType, refId }, data: { createdAt: at } });
    await db.stockUnitEvent.updateMany({ where: { refType, refId }, data: { createdAt: at } });
  };
  const moveCustomer = async (customerId: string | null | undefined, at: Date) => {
    if (customerId) await db.customer.updateMany({ where: { id: customerId, createdAt: { gt: at } }, data: { createdAt: at } });
  };
  const moveSale = async (saleId: string, at: Date) => {
    const sale = await db.sale.update({ where: { id: saleId }, data: { createdAt: at }, select: { customerId: true } });
    await db.payment.updateMany({ where: { saleId }, data: { createdAt: at } });
    await moveLedger("SALE", saleId, at);
    await moveCustomer(sale.customerId, at);
    // the warranty runs from the (new) date of the sale
    const covered = await db.saleItem.findMany({ where: { saleId, warrantyDays: { not: null } }, select: { id: true, warrantyDays: true } });
    for (const item of covered) {
      await db.saleItem.update({ where: { id: item.id }, data: { warrantyUntil: warrantyUntil(at, item.warrantyDays!) } });
    }
  };

  // ───────────── the stock this run owns ─────────────
  const ownUnits: OwnUnit[] = [];
  const ownQty = new Map<string, number>();
  const qtyKey = (outletId: string, variantId: string) => `${outletId}:${variantId}`;
  const qtyOf = (outletId: string, variantId: string) => ownQty.get(qtyKey(outletId, variantId)) ?? 0;
  const addQty = (outletId: string, variantId: string, n: number) => ownQty.set(qtyKey(outletId, variantId), qtyOf(outletId, variantId) + n);
  const takeUnit = (outletId: string, kinds: PhoneKind[]): OwnUnit | null => {
    const here = ownUnits.filter((u) => u.outletId === outletId && kinds.includes(u.kind));
    if (here.length === 0) return null;
    const unit = pick(here);
    ownUnits.splice(ownUnits.indexOf(unit), 1);
    return unit;
  };

  // ───────────── cash drawers: the POS sells only with the drawer open ─────────────
  const openedHere: { outletId: string; sessionId: string; openingCents: number }[] = [];
  if (profile.cashRequireOpenDrawer) {
    for (const outlet of outlets) {
      if (await db.cashSession.findUnique({ where: { openOutletId: outlet.id } })) continue;
      const last = await db.cashSession.findFirst({ where: { outletId: outlet.id, status: "CLOSED" }, orderBy: { closedAt: "desc" } });
      const openingCents = last?.leftInDrawerCents ?? 20000;
      const session = await openCashDrawer(ctxFor(outlet.id), { openingCents, note: "Opened for npm run demo:activity" });
      openedHere.push({ outletId: outlet.id, sessionId: session.id, openingCents });
    }
  }

  // ───────────── deliveries ─────────────
  const suppliers = await db.supplier.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  const phoneSupplier =
    suppliers.find((s) => /distribut/i.test(s.name)) ??
    suppliers[0] ??
    (await createSupplier(ctxFor(outlets[0].id), { name: "Demo Distributor Pte Ltd", phone: "6000 1000" }));
  const accessorySupplier = suppliers.find((s) => /accessor/i.test(s.name)) ?? phoneSupplier;
  const priceById = new Map(variants.map((v) => [v.id, v.priceCents]));

  /** Goods that came before the supplier's invoice: its costs are entered on that day */
  const invoiceCostPlan: { dayIndex: number; run: (at: Date) => Promise<void> }[] = [];
  const enterCostsLater = async (goodsReceiptId: string, outletId: string, costs: Map<string, number>, at: Date) => {
    const person = staff.find(
      (p) => can(p.access, "purchasing.manage") && can(p.access, "reports.view") && (p.outletIds === null || p.outletIds.includes(outletId)),
    );
    const items = await db.goodsReceiptItem.findMany({ where: { goodsReceiptId } });
    const result = await enterInvoiceCosts(ctxFor(outletId, person ?? owner), goodsReceiptId, {
      lines: items.map((i) => ({ goodsReceiptItemId: i.id, unitCostCents: costs.get(i.variantId) ?? i.unitCostCents })),
      supplierInvoiceNo: `INV-${between(100000, 999999)}`,
    });
    if (result.adjustmentNumber) {
      const adjustment = await db.stockAdjustment.update({ where: { number: result.adjustmentNumber }, data: { createdAt: at } });
      await moveLedger("ADJUSTMENT", adjustment.id, at);
    }
    await db.goodsReceiptCostChange.updateMany({ where: { goodsReceiptId }, data: { createdAt: at } });
    summary.invoiceCostsEntered.push(result.goodsReceiptNumber);
  };

  const receive = async (
    outletId: string,
    supplierId: string,
    at: Date,
    items: { variantId: string; quantity: number; unitCostCents: number; kind: PhoneKind | null }[],
    /** the supplier's invoice comes later: received at cost 0, costs entered on that day (null = still waiting) */
    invoiceLater?: { dayIndex: number | null },
  ) => {
    const lines = items.filter((i) => i.quantity > 0);
    if (lines.length === 0) return;
    const ctx = ctxFor(outletId, staffAt(outletId, "purchasing.manage"));
    const po = await createPurchaseOrder(ctx, {
      supplierId,
      outletId,
      submit: true,
      notes: invoiceLater ? `${DEMO_ACTIVITY_NOTE} · no invoice yet` : DEMO_ACTIVITY_NOTE,
      items: lines.map(({ variantId, quantity, unitCostCents }) => ({ variantId, quantity, unitCostCents: invoiceLater ? 0 : unitCostCents })),
    });
    const kindOf = new Map(lines.map((l) => [l.variantId, l.kind]));
    const poItems = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
    const imeis = new Map(poItems.map((i) => [i.id, kindOf.get(i.variantId) ? Array.from({ length: i.quantity }, () => nextImei()) : null]));
    const receipt = await receivePurchaseOrder(ctx, po.id, {
      notes: `Delivery order DO-${between(10000, 99999)}`,
      lines: poItems.map((i) => ({ purchaseOrderItemId: i.id, quantity: i.quantity, units: imeis.get(i.id)?.map((imei) => ({ imei })) })),
    });
    const orderedAt = addDays(at, -between(1, 3));
    await db.purchaseOrder.update({ where: { id: po.id }, data: { createdAt: orderedAt, orderedAt } });
    await db.goodsReceipt.update({ where: { id: receipt.goodsReceiptId }, data: { receivedAt: at } });
    await moveLedger("GOODS_RECEIPT", receipt.goodsReceiptId, at);
    const allImeis = [...imeis.values()].flatMap((list) => list ?? []);
    if (allImeis.length > 0) {
      const units = await db.stockUnit.findMany({ where: { imei: { in: allImeis } }, select: { id: true, imei: true, variantId: true } });
      await db.stockUnit.updateMany({ where: { id: { in: units.map((u) => u.id) } }, data: { createdAt: at } });
      for (const u of units) {
        ownUnits.push({ id: u.id, imei: u.imei ?? "", variantId: u.variantId, outletId, kind: kindOf.get(u.variantId) ?? "NEW", priceCents: priceById.get(u.variantId) ?? 0 });
      }
    }
    for (const l of lines) if (!l.kind) addQty(outletId, l.variantId, l.quantity);
    summary.deliveries += 1;
    if (invoiceLater) {
      const costs = new Map(lines.map((l) => [l.variantId, l.unitCostCents]));
      const number = (await db.goodsReceipt.findUnique({ where: { id: receipt.goodsReceiptId }, select: { number: true } }))!.number;
      if (invoiceLater.dayIndex === null) summary.waitingForInvoice.push(number);
      else invoiceCostPlan.push({ dayIndex: invoiceLater.dayIndex, run: (when) => enterCostsLater(receipt.goodsReceiptId, outletId, costs, when) });
    }
  };
  const ownUnitsOf = (outletId: string, variantId: string) => ownUnits.filter((u) => u.outletId === outletId && u.variantId === variantId).length;
  /**
   * First delivery: a full shelf. Weekly after that: top up the models / items running low. At the first outlet, the
   * second phone delivery comes before its invoice (costs entered 3 days later) and so does the last one (still waiting).
   */
  const lastWeekly = Math.floor((days - 1) / 7) * 7;
  const invoiceLaterFor = (outletId: string, index: number): { dayIndex: number | null } | undefined => {
    if (outletId !== outlets[0].id || days < 10) return undefined;
    if (index === 7) return { dayIndex: Math.min(10, days - 1) };
    if (index === lastWeekly && lastWeekly > 7) return { dayIndex: null };
    return undefined;
  };
  const deliverPhones = (outletId: string, at: Date, index: number, first = index === 0) =>
    receive(
      outletId,
      phoneSupplier.id,
      at,
      [
      ...newPhones.map((v) => {
        const have = ownUnitsOf(outletId, v.id);
        return { variantId: v.id, quantity: first ? between(4, 6) : have < 2 ? between(3, 5) - have : 0, unitCostCents: costOf(v, 0.86), kind: "NEW" as const };
      }),
      ...refurbished.map((v) => {
        const have = ownUnitsOf(outletId, v.id);
        return { variantId: v.id, quantity: first ? between(2, 3) : have < 1 ? between(1, 2) : 0, unitCostCents: costOf(v, 0.72), kind: "REFURBISHED" as const };
      }),
      ],
      invoiceLaterFor(outletId, index),
    );
  const deliverAccessories = (outletId: string, at: Date, first: boolean) =>
    receive(
      outletId,
      accessorySupplier.id,
      at,
      accessories.map((v) => ({
        variantId: v.id,
        quantity: first ? between(40, 60) : qtyOf(outletId, v.id) < 15 ? between(30, 45) : 0,
        unitCostCents: costOf(v, 0.3),
        kind: null,
      })),
    );

  // ───────────── selling ─────────────
  const accessorySales: { saleId: string; saleItemId: string; outletId: string; dayIndex: number; methodId: string }[] = [];

  const sell = async (outletId: string, at: Date, dayIndex: number) => {
    const lines: SaleLine[] = [];
    const addAccessories = (count: number) => {
      for (let i = 0; i < count; i++) {
        const v = pick(accessories);
        const quantity = chance(0.15) ? 2 : 1;
        if (lines.some((l) => l.variantId === v.id) || qtyOf(outletId, v.id) < quantity) continue;
        addQty(outletId, v.id, -quantity);
        lines.push({ variantId: v.id, quantity, unitPriceCents: v.priceCents });
      }
    };
    const addService = () => {
      if (services.length === 0) return;
      const s = pick(services);
      if (!lines.some((l) => l.variantId === s.id)) lines.push({ variantId: s.id, quantity: 1, unitPriceCents: s.priceCents });
    };

    let phone = false;
    const r = random();
    if (r < 0.3) {
      const unit = takeUnit(outletId, ["NEW"]);
      if (unit) {
        phone = true;
        const discountCents = chance(0.3) ? between(2, 8) * 1000 : 0;
        lines.push({ variantId: unit.variantId, stockUnitId: unit.id, quantity: 1, unitPriceCents: unit.priceCents, discountCents: Math.min(discountCents, unit.priceCents) });
        if (chance(0.65)) addAccessories(between(1, 2));
        if (chance(0.25)) addService();
      }
    } else if (r < 0.4) {
      const unit = takeUnit(outletId, ["USED", "REFURBISHED"]);
      if (unit) {
        phone = true;
        lines.push({ variantId: unit.variantId, stockUnitId: unit.id, quantity: 1, unitPriceCents: unit.priceCents });
        if (chance(0.5)) addAccessories(1);
      }
    } else if (r < 0.92) {
      addAccessories(between(1, 3));
    } else {
      addAccessories(1);
      addService();
    }
    if (lines.length === 0) addAccessories(2);
    if (lines.length === 0) return;

    const method = tenderFor(phone);
    const customer = chance(phone ? 0.85 : 0.3) ? pick(CUSTOMERS) : null;
    const totalCents = totalOf(outletId, lines);
    const cashier = staffAt(outletId);
    const salespersonId = salespersonFor(outletId, cashier);
    const sale = await checkout(ctxFor(outletId, cashier), {
      lines: lines.map((l) => ({ ...l, salespersonId })),
      payments: [{ paymentMethodId: method.id, amountCents: totalCents }],
      customer,
      notes: DEMO_ACTIVITY_NOTE,
    });
    await moveSale(sale.id, at);
    summary.sales += 1;
    summary.salesCents += totalCents;
    if (lines.some((l) => accessoryIds.includes(l.variantId))) {
      const item = await db.saleItem.findFirst({ where: { saleId: sale.id, variantId: { in: accessoryIds } }, select: { id: true } });
      if (item) accessorySales.push({ saleId: sale.id, saleItemId: item.id, outletId, dayIndex, methodId: method.id });
    }
  };

  // ───────────── buy-backs: used phones into stock (sold later) ─────────────
  const buyBack = async (outletId: string, at: Date) => {
    if (usedModels.length === 0) return;
    const v = pick(usedModels);
    const seller = pick(CUSTOMERS);
    const grade = pick(["A", "A", "B", "B", "B", "C"] as const);
    const share = grade === "A" ? 0.62 : grade === "B" ? 0.55 : 0.45;
    const identifier = nextImei();
    const tradeIn = await createBuyBack(ctxFor(outletId, staffAt(outletId, "tradeins.create")), {
      seller: {
        name: seller.name,
        phone: seller.phone,
        idType: "NRIC",
        idNumber: `${pick(["S", "T"])}${between(1000000, 9999999)}${pick([..."ABCDEFGHIZJ"])}`,
        address: `Blk ${between(100, 899)} Demo Street ${between(11, 99)}, #${String(between(2, 15)).padStart(2, "0")}-${between(10, 99)}, Singapore`,
      },
      devices: [
        {
          variantId: v.id,
          identifier,
          grade,
          batteryHealth: between(78, 95),
          checklist: { accountRemoved: true, powersOn: true, screenOk: grade !== "C", bodyOk: grade === "A", camerasOk: true, biometricsOk: true, audioOk: true, networkOk: true },
          priceCents: roundTo(v.priceCents * share, 1000),
        },
      ],
      policeScreened: true,
      paymentMethodId: (methodNamed(/paynow/i) ?? methodNamed(/bank/i) ?? methods[0]).id,
      notes: DEMO_ACTIVITY_NOTE,
    });
    const moved = await db.tradeIn.update({ where: { id: tradeIn.id }, data: { createdAt: at }, select: { customerId: true } });
    await moveLedger("TRADE_IN", tradeIn.id, at);
    await moveCustomer(moved.customerId, at);
    const unit = await db.stockUnit.findUnique({ where: { imei: identifier }, select: { id: true } });
    if (unit) {
      await db.stockUnit.update({ where: { id: unit.id }, data: { createdAt: at } });
      const sellShare = grade === "A" ? 1 : grade === "B" ? 0.92 : 0.82;
      ownUnits.push({ id: unit.id, imei: identifier, variantId: v.id, outletId, kind: "USED", priceCents: roundTo(v.priceCents * sellShare, 1000) });
    }
    summary.buyBacks += 1;
  };

  // ───────────── repairs: taken in → quoted → repaired → collected and paid 1–3 days later ─────────────
  const collections: { jobId: string; outletId: string; at: Date; dayIndex: number }[] = [];
  const takeInRepair = async (outletId: string, at: Date, dayIndex: number) => {
    const customer = pick(CUSTOMERS);
    const job = pick(REPAIR_JOBS);
    const ctx = ctxFor(outletId, staffAt(outletId, "repairs.manage"));
    const labourCents = roundTo(between(...job.labourDollars) * 100, 500);
    const partCents = job.part ? roundTo(between(...job.part.dollars) * 100, 500) : 0;
    const created = await createRepairJob(ctx, {
      customer,
      device: pick(REPAIR_DEVICES),
      problem: job.problem,
      condition: { powersOn: "YES", screenCracked: job.screenCracked ? "YES" : "NO", waterDamage: "NO" },
      accessories: chance(0.3) ? "Phone case" : null,
      estimateCents: labourCents + partCents,
    });
    await addRepairLine(ctx, created.id, { kind: "LABOUR", description: job.labour, quantity: 1, priceCents: labourCents });
    if (job.part) {
      await addRepairLine(ctx, created.id, { kind: "PART_OTHER", description: job.part.name, quantity: 1, priceCents: partCents, costCents: roundTo(partCents * 0.45, 100) });
    }
    await changeRepairStatus(ctx, created.id, { to: "QUOTED" });
    await changeRepairStatus(ctx, created.id, { to: "IN_PROGRESS" });

    // a job taken in just now cannot have been quoted / approved in the future
    const later = (minutes: number) => new Date(Math.max(at.getTime(), Math.min(at.getTime() + minutes * 60_000, now.getTime() - 60_000)));
    const quotedAt = later(5);
    const approvedAt = later(between(15, 90));
    const readyIndex = dayIndex + between(0, 2);
    const readyAt = readyIndex === dayIndex ? new Date(approvedAt.getTime() + between(60, 240) * 60_000) : timeOn(Math.min(readyIndex, lastIndex), 660, 1200);
    const ready = readyIndex <= lastIndex && readyAt.getTime() < now.getTime() && readyAt.getTime() > approvedAt.getTime();
    if (ready) await changeRepairStatus(ctx, created.id, { to: "READY", outcome: "REPAIRED" });

    const moved = await db.repairJob.update({
      where: { id: created.id },
      data: { createdAt: at, quotedAt, approvedAt, ...(ready ? { readyAt } : {}) },
      select: { customerId: true },
    });
    await moveCustomer(moved.customerId, at);
    await db.repairLine.updateMany({ where: { jobId: created.id }, data: { createdAt: at } });
    const timeline: Partial<Record<string, Date>> = { RECEIVED: at, QUOTED: quotedAt, IN_PROGRESS: approvedAt, READY: readyAt };
    for (const update of await db.repairUpdate.findMany({ where: { jobId: created.id }, select: { id: true, status: true } })) {
      const when = timeline[update.status];
      if (when) await db.repairUpdate.update({ where: { id: update.id }, data: { createdAt: when } });
    }
    summary.repairs += 1;

    // most customers collect 1–3 days after "ready"; the latest ones are still waiting (or still being repaired)
    const collectIndex = readyIndex + between(1, 3);
    if (ready && collectIndex <= lastIndex) {
      const collectAt = timeOn(collectIndex, 780, 1260);
      if (collectAt.getTime() > readyAt.getTime()) collections.push({ jobId: created.id, outletId, at: collectAt, dayIndex: collectIndex });
    }
  };
  const collectRepair = async (jobId: string, outletId: string, at: Date) => {
    const job = await db.repairJob.findUnique({ where: { id: jobId }, include: { lines: true } });
    const variant = await db.productVariant.findUnique({ where: { sku: REPAIR_SERVICE_SKU }, select: { id: true } });
    if (!job || job.status !== "READY" || !variant) return;
    const chargeCents = job.lines.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);
    if (chargeCents === 0) return;
    const lines: SaleLine[] = [{ variantId: variant.id, quantity: 1, unitPriceCents: chargeCents }];
    const totalCents = totalOf(outletId, lines);
    const sale = await checkout(ctxFor(outletId, staffAt(outletId)), {
      repairId: jobId,
      lines,
      payments: [{ paymentMethodId: tenderFor(false).id, amountCents: totalCents }],
      notes: DEMO_ACTIVITY_NOTE,
    });
    await moveSale(sale.id, at);
    await db.repairJob.update({ where: { id: jobId }, data: { collectedAt: at } });
    await db.repairUpdate.updateMany({ where: { jobId, status: "COLLECTED" }, data: { createdAt: at } });
    summary.sales += 1;
    summary.salesCents += totalCents;
    summary.repairsCollected += 1;
  };

  // ───────────── now and then an accessory comes back (refund, back into stock) ─────────────
  const refundOne = async (outletId: string, at: Date, dayIndex: number) => {
    const candidates = accessorySales.filter((s) => s.outletId === outletId && s.dayIndex < dayIndex && s.dayIndex >= dayIndex - 7);
    if (candidates.length === 0) return;
    const chosen = pick(candidates);
    accessorySales.splice(accessorySales.indexOf(chosen), 1);
    const item = await db.saleItem.findUnique({ where: { id: chosen.saleItemId } });
    if (!item || item.refundedQuantity >= item.quantity) return;
    const refund = await refundSale(ctxFor(outletId, staffAt(outletId, "sales.refund")), chosen.saleId, {
      items: [{ saleItemId: item.id, quantity: 1, disposition: "RESTOCK" }],
      paymentMethodId: chosen.methodId,
      reason: pick(["Customer changed mind", "Bought the wrong model", "Bought it twice"]),
    });
    await db.refund.update({ where: { id: refund.id }, data: { createdAt: at } });
    await moveLedger("REFUND", refund.id, at);
    addQty(outletId, item.variantId, 1);
    summary.refunds += 1;
  };

  // ───────────── now and then a faulty accessory is swapped for a new one (exchange: one sale, the old one comes back defective) ─────────────
  const exchangeOne = async (outletId: string, at: Date, dayIndex: number) => {
    const candidates = accessorySales.filter((s) => s.outletId === outletId && s.dayIndex < dayIndex && s.dayIndex >= dayIndex - 14);
    if (candidates.length === 0) return;
    const chosen = pick(candidates);
    const item = await db.saleItem.findUnique({ where: { id: chosen.saleItemId } });
    const v = accessories.find((a) => a.id === item?.variantId);
    if (!item || !v || item.refundedQuantity >= item.quantity || qtyOf(outletId, v.id) < 1) return;
    // an exchange needs both: refunds and selling
    const cashier = staffAt(outletId, "sales.refund");
    if (!can(cashier.access, "pos.sell")) return;
    accessorySales.splice(accessorySales.indexOf(chosen), 1);
    addQty(outletId, v.id, -1);
    // the same accessory again at today's price: what they paid for the faulty one pays for it, the difference either way
    const creditCents = refundAmountForLine(item, 1);
    const lines: SaleLine[] = [{ variantId: v.id, quantity: 1, unitPriceCents: v.priceCents }];
    const totalCents = totalOf(outletId, lines);
    const sale = await checkout(ctxFor(outletId, cashier), {
      lines: lines.map((l) => ({ ...l, salespersonId: cashier.user.id })),
      payments: totalCents > creditCents ? [{ paymentMethodId: chosen.methodId, amountCents: totalCents - creditCents }] : [],
      exchange: {
        saleId: chosen.saleId,
        items: [{ saleItemId: item.id, quantity: 1, disposition: "DEFECTIVE" }],
        reason: pick(["Not charging (warranty)", "Cracked out of the box", "Stopped working after a week"]),
        refundMethodId: creditCents > totalCents ? chosen.methodId : null,
      },
      notes: DEMO_ACTIVITY_NOTE,
    });
    await moveSale(sale.id, at);
    const refund = await db.refund.findFirst({ where: { exchangeSaleId: sale.id }, select: { id: true } });
    if (refund) {
      await db.refund.update({ where: { id: refund.id }, data: { createdAt: at } });
      await moveLedger("REFUND", refund.id, at);
    }
    summary.sales += 1;
    summary.salesCents += totalCents;
    summary.exchanges += 1;
  };

  // ───────────── supplier returns: a DOA phone (replaced), faulty accessories (credit note), one still waiting ─────────────
  const returnPlan: { dayIndex: number; run: (at: Date) => Promise<void> }[] = [];
  const settleLater = (returnId: string, outletId: string, dayIndex: number, answer: "REPLACEMENT" | "CREDIT", replacement: OwnUnit | null) => {
    if (dayIndex > lastIndex) return;
    returnPlan.push({
      dayIndex,
      run: async (at) => {
        const doc = await db.supplierReturn.findUnique({ where: { id: returnId }, include: { items: true } });
        if (!doc || doc.status !== "SENT" || doc.createdAt.getTime() >= at.getTime()) return;
        const imei = replacement ? nextImei() : null;
        await settleSupplierReturn(ctxFor(outletId, staffAt(outletId, "purchasing.manage")), returnId, {
          lines: doc.items.map((i) => ({ itemId: i.id, outcome: answer, ...(imei && i.stockUnitId ? { units: [{ imei }] } : {}) })),
          creditNoteNo: answer === "CREDIT" ? `CN-${between(1000, 9999)}` : null,
        });
        await db.supplierReturn.update({ where: { id: returnId }, data: { settledAt: at } });
        await db.inventoryMovement.updateMany({
          where: { refType: "SUPPLIER_RETURN", refId: returnId, type: { in: ["SUPPLIER_REPLACEMENT", "SUPPLIER_RETURN_CANCEL"] } },
          data: { createdAt: at },
        });
        await db.stockUnitEvent.updateMany({ where: { refType: "SUPPLIER_RETURN", refId: returnId, toStatus: { not: "RETURNED" } }, data: { createdAt: at } });
        if (imei && replacement) {
          const unit = await db.stockUnit.findUnique({ where: { imei }, select: { id: true, variantId: true } });
          if (unit) {
            await db.stockUnit.update({ where: { id: unit.id }, data: { createdAt: at } });
            ownUnits.push({ ...replacement, id: unit.id, imei, variantId: unit.variantId });
          }
        }
      },
    });
  };
  const sendBack = async (
    outletId: string,
    at: Date,
    dayIndex: number,
    what: { kind: "phone"; answer: "REPLACEMENT" | null } | { kind: "accessory"; quantity: number; answer: "CREDIT" | null },
  ) => {
    const ctx = ctxFor(outletId, staffAt(outletId, "purchasing.manage"));
    let created: { id: string; number: string };
    let phone: OwnUnit | null = null;
    if (what.kind === "phone") {
      phone = takeUnit(outletId, ["NEW"]);
      if (!phone) return;
      created = await createSupplierReturn(ctx, {
        supplierId: phoneSupplier.id,
        outletId,
        reason: "DOA",
        reference: `RMA-${between(10000, 99999)}`,
        notes: DEMO_ACTIVITY_NOTE,
        items: [{ identifier: phone.imei, note: pick(["No power out of the box", "Screen flickering", "Face ID not working"]) }],
      });
    } else {
      const v = accessories.find((a) => qtyOf(outletId, a.id) >= what.quantity + 5);
      if (!v) return;
      addQty(outletId, v.id, -what.quantity);
      created = await createSupplierReturn(ctx, {
        supplierId: accessorySupplier.id,
        outletId,
        reason: what.answer ? "DEFECTIVE" : "WRONG_ITEM",
        notes: DEMO_ACTIVITY_NOTE,
        items: [{ variantId: v.id, quantity: what.quantity, note: what.answer ? "Not charging" : "Wrong colour delivered" }],
      });
    }
    await db.supplierReturn.update({ where: { id: created.id }, data: { createdAt: at } });
    await moveLedger("SUPPLIER_RETURN", created.id, at);
    summary.supplierReturns += 1;
    if (what.answer) settleLater(created.id, outletId, dayIndex + between(3, 6), what.answer, phone);
  };
  if (days >= 10) {
    const second = outlets[1 % outlets.length];
    const phoneDay = Math.floor(days * 0.3);
    const accessoryDay = Math.floor(days * 0.5);
    returnPlan.push({ dayIndex: phoneDay, run: (at) => sendBack(outlets[0].id, at, phoneDay, { kind: "phone", answer: "REPLACEMENT" }) });
    returnPlan.push({ dayIndex: accessoryDay, run: (at) => sendBack(second.id, at, accessoryDay, { kind: "accessory", quantity: 3, answer: "CREDIT" }) });
    returnPlan.push({ dayIndex: lastIndex - 1, run: (at) => sendBack(outlets[0].id, at, lastIndex - 1, { kind: "accessory", quantity: 2, answer: null }) });
  }

  // ───────────── shop expenses: Lalamove, stationery, food … paid by PayNow / card (cash ones only come out of today's drawer) ─────────────
  await ensureExpenseCategories(db);
  const expenseCategories = await listExpenseCategories(db);
  const expenseMethods = methods.filter((m) => /paynow|card|bank/i.test(m.name));
  const EXPENSES: { category: string; what: string; payee: string; from: number; to: number }[] = [
    { category: "Delivery / Lalamove", what: "Lalamove: stock to the other outlet", payee: "Lalamove", from: 1200, to: 3800 },
    { category: "Delivery / Lalamove", what: "Lalamove: phone to a customer", payee: "Lalamove", from: 1100, to: 2500 },
    { category: "Stationery & supplies", what: "Receipt paper and labels", payee: "Popular", from: 800, to: 3500 },
    { category: "Food & drinks", what: "Drinks for staff", payee: "7-Eleven", from: 500, to: 2000 },
    { category: "Cleaning", what: "Screen cleaner and cloths", payee: "NTUC", from: 600, to: 2400 },
    { category: "Transport", what: "Grab to collect stock", payee: "Grab", from: 1200, to: 2800 },
  ];
  const recordExpense = async (outletId: string, at: Date) => {
    const kind = pick(EXPENSES);
    const category = expenseCategories.find((c) => c.name === kind.category) ?? expenseCategories[0];
    const method = expenseMethods.length > 0 ? pick(expenseMethods) : null;
    if (!category || !method) return;
    const amountCents = Math.round(between(kind.from, kind.to) / 10) * 10;
    const created = await createExpense(ctxFor(outletId, staffAt(outletId, "expenses.record")), {
      outletId,
      categoryId: category.id,
      description: kind.what,
      payee: kind.payee,
      amountCents,
      paymentMethodId: method.id,
      date: toDateInputValue(at),
    });
    await db.expense.update({ where: { id: created.id }, data: { spentAt: at, createdAt: at } });
    summary.expenses += 1;
    summary.expensesCents += amountCents;
  };

  // ───────────── company invoices (B2B): wholesale on account, paid later by bank transfer ─────────────
  const COMPANIES = [
    { name: "Demo Trading Pte Ltd", uen: "201900001D", gstRegNo: "M90000001D", address: "10 Demo Road\nSingapore 400010", contactName: "Mr Lim", creditTermDays: 30, creditLimitCents: 2000000 },
    { name: "Demo Phones Sdn Bhd", uen: null, gstRegNo: null, address: "Johor Bahru", country: "Malaysia", contactName: "Ms Wong", creditTermDays: 14, creditLimitCents: null },
  ];
  const companyIds: string[] = [];
  const bankMethod = methodNamed(/bank/i) ?? payNow;
  const invoicePlan: { dayIndex: number; run: (at: Date) => Promise<void> }[] = [];
  const issueInvoice = async (company: number, at: Date, payLaterDay: number | null) => {
    const outletId = outlets[0].id;
    const ctx = ctxFor(outletId, staffAt(outletId, "invoices.manage"));
    if (!companyIds[company]) {
      const existing = await db.customer.findFirst({ where: { isBusiness: true, name: COMPANIES[company].name } });
      companyIds[company] = existing?.id ?? (await saveCompanyCustomer(ctx, null, COMPANIES[company])).id;
    }
    const phones = [takeUnit(outletId, ["NEW"]), takeUnit(outletId, ["NEW"])].filter((u): u is OwnUnit => u !== null);
    const accessory = accessories.find((v) => qtyOf(outletId, v.id) >= 15);
    if (phones.length === 0 && !accessory) return;
    if (accessory) addQty(outletId, accessory.id, -10);
    const cost = async (unitId: string) => (await db.stockUnit.findUnique({ where: { id: unitId }, select: { costCents: true } }))?.costCents ?? 0;
    const lines = [
      ...(await Promise.all(phones.map(async (u) => ({ variantId: u.variantId, stockUnitId: u.id, quantity: 1, unitPriceCents: Math.round(((await cost(u.id)) * 1.06) / 100) * 100 })))),
      ...(accessory ? [{ variantId: accessory.id, quantity: 10, unitPriceCents: Math.round((accessory.costCents * 1.4) / 100) * 100 }] : []),
    ];
    const created = await createInvoice(ctx, {
      outletId,
      customerId: companyIds[company],
      pricesIncludeTax: false,
      zeroRated: company === 1,
      customerRef: `PO-${between(1000, 9999)}`,
      notes: DEMO_ACTIVITY_NOTE,
      lines,
    });
    const terms = COMPANIES[company].creditTermDays;
    await db.sale.update({ where: { id: created.id }, data: { dueDate: addDays(startOfDay(at), terms) } });
    await moveSale(created.id, at);
    summary.invoices.push(created.number);
    if (payLaterDay !== null && payLaterDay <= lastIndex) {
      invoicePlan.push({
        dayIndex: payLaterDay,
        run: async (when) => {
          const sale = await db.sale.findUnique({ where: { id: created.id }, select: { balanceCents: true } });
          if (!sale || sale.balanceCents <= 0) return;
          const paid = await receiveCustomerPayment(ctx, {
            customerId: companyIds[company],
            amountCents: Math.round(sale.balanceCents / 2),
            paymentMethodId: bankMethod.id,
            reference: `FAST ${between(100000, 999999)}`,
            date: toDateInputValue(when),
            allocations: [{ saleId: created.id, amountCents: Math.round(sale.balanceCents / 2) }],
          });
          await db.customerPayment.update({ where: { id: paid.id }, data: { receivedAt: when, createdAt: when } });
        },
      });
    }
  };
  if (days >= 10) {
    // an export invoice early on that is not paid yet (shows as overdue), and a local one paid in part
    const early = Math.floor(days * 0.1);
    const later = Math.floor(days * 0.5);
    invoicePlan.push({ dayIndex: early, run: (at) => issueInvoice(1, at, null) });
    invoicePlan.push({ dayIndex: later, run: (at) => issueInvoice(0, at, later + 8) });
  }

  // ───────────── day by day, in time order ─────────────
  for (let index = 0; index < days; index++) {
    const weekend = isWeekend(index);
    const events: PlannedEvent[] = [];
    for (const outlet of outlets) {
      // deliveries come before opening: the first day, then every 7 days for what is running low
      if (index % 7 === 0) {
        events.push({ at: timeOn(index, 540, 570), run: (at) => deliverPhones(outlet.id, at, index) });
        events.push({ at: timeOn(index, 575, 600), run: (at) => deliverAccessories(outlet.id, at, index === 0) });
      }
      const salesToday = weekend ? between(3, 7) : between(1, 5);
      for (let i = 0; i < salesToday; i++) events.push({ at: timeOn(index), run: (at) => sell(outlet.id, at, index) });
      if (chance(0.28)) events.push({ at: timeOn(index), run: (at) => buyBack(outlet.id, at) });
      if (chance(0.35)) events.push({ at: timeOn(index, 660, 1140), run: (at) => takeInRepair(outlet.id, at, index) });
      if (chance(0.07)) events.push({ at: timeOn(index), run: (at) => refundOne(outlet.id, at, index) });
      if (chance(0.05)) events.push({ at: timeOn(index), run: (at) => exchangeOne(outlet.id, at, index) });
      if (chance(0.3)) events.push({ at: timeOn(index), run: (at) => recordExpense(outlet.id, at) });
    }
    for (const c of collections.filter((c) => c.dayIndex === index)) events.push({ at: c.at, run: (at) => collectRepair(c.jobId, c.outletId, at) });
    for (const r of returnPlan.filter((r) => r.dayIndex === index)) events.push({ at: timeOn(index, 900, 1080), run: r.run });
    for (const r of invoicePlan.filter((r) => r.dayIndex === index)) events.push({ at: timeOn(index, 600, 840), run: r.run });
    for (const r of invoiceCostPlan.filter((r) => r.dayIndex === index)) events.push({ at: timeOn(index, 600, 700), run: r.run });
    events.sort((a, b) => a.at.getTime() - b.at.getTime());
    const salesBefore = summary.sales;
    for (const event of events) await event.run(event.at);
    log(`  ${toDateInputValue(dayAt(index))}${weekend ? " (weekend)" : ""}: ${summary.sales - salesBefore} sale(s)`);
  }

  // ───────────── today: an open reservation and an open pre-order ─────────────
  const first = outlets[0];
  const reserved = takeUnit(first.id, ["NEW"]);
  if (reserved) {
    const accessory = accessories.find((v) => qtyOf(first.id, v.id) > 0);
    if (accessory) addQty(first.id, accessory.id, -1);
    const order = await createOrder(ctxFor(first.id, staffAt(first.id, "orders.create")), {
      kind: "RESERVE",
      customer: CUSTOMERS[3],
      items: [
        { kind: "unit", identifier: reserved.imei, unitPriceCents: reserved.priceCents },
        ...(accessory ? [{ kind: "variant", variantId: accessory.id, quantity: 1, unitPriceCents: accessory.priceCents }] : []),
      ],
      holdUntil: toDateInputValue(addDays(now, 3)),
      notes: "Collecting after payday",
      deposit: { paymentMethodId: payNow.id, amountCents: 10000 },
    });
    summary.orders.push(order.number);
  }
  const scarce = [...newPhones].sort(
    (a, b) => ownUnits.filter((u) => u.outletId === first.id && u.variantId === a.id).length - ownUnits.filter((u) => u.outletId === first.id && u.variantId === b.id).length,
  )[0];
  const preorder = await createOrder(ctxFor(first.id, staffAt(first.id, "orders.create")), {
    kind: "PREORDER",
    customer: CUSTOMERS[8],
    items: [{ kind: "variant", variantId: scarce.id, quantity: 1, unitPriceCents: scarce.priceCents }],
    notes: "Call when it arrives",
    deposit: { paymentMethodId: payNow.id, amountCents: 30000 },
  });
  summary.orders.push(preorder.number);

  // ───────────── a sale dated before its drawer was opened does not belong to that drawer (none of it was cash) ─────────────
  await db.$executeRaw`
    UPDATE "Sale" AS s SET "cashSessionId" = NULL FROM "CashSession" AS c
    WHERE s."cashSessionId" = c.id AND s."createdAt" < c."openedAt"`;
  await db.$executeRaw`
    UPDATE "Refund" AS r SET "cashSessionId" = NULL FROM "CashSession" AS c
    WHERE r."cashSessionId" = c.id AND r."createdAt" < c."openedAt"`;
  await db.$executeRaw`
    UPDATE "TradeIn" AS t SET "cashSessionId" = NULL FROM "CashSession" AS c
    WHERE t."cashSessionId" = c.id AND t."createdAt" < c."openedAt"`;

  // ───────────── drawers opened for this run: close them again (no cash was taken; terminals match) ─────────────
  for (const opened of openedHere) {
    const settlement = await settlementLinesFor(db, opened.sessionId);
    await closeCashDrawer(ctxFor(opened.outletId), {
      sessionId: opened.sessionId,
      countedCents: opened.openingCents,
      leftInDrawerCents: opened.openingCents,
      note: "Closed after npm run demo:activity (card / NETS / PayNow only)",
      settlements: settlement.map((l) => ({ paymentMethodId: l.paymentMethodId, reportedCents: l.expectedCents })),
    });
  }

  // ───────────── stock movements: running balance in date order ─────────────
  await db.$executeRaw`
    UPDATE "InventoryMovement" AS m
    SET "balanceAfter" = s.running
    FROM (
      SELECT id, (SUM(quantity) OVER (PARTITION BY "outletId", "variantId" ORDER BY "createdAt", id))::int AS running
      FROM "InventoryMovement"
    ) AS s
    WHERE m.id = s.id AND m."balanceAfter" <> s.running`;

  return summary;
}
