/**
 * Verifies the inventory invariants of one tenant (docs/03-inventory-states.md §3).
 *   npm run inventory:check                (tenant "demo")
 *   npm run inventory:check -- --tenant myshop
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { getTenantDb } from "@/lib/db/tenant";
import { resolveTenantBySlug } from "@/modules/tenant";
import { requireEnv, runCli } from "./lib/cli";
import { assertDatabaseReachable } from "./lib/env";

const CHECKS: { name: string; sql: string }[] = [
  {
    name: "StockLevel = sum of ledger movements",
    sql: `SELECT sl."outletId", sl."variantId", sl.quantity, COALESCE(SUM(m.quantity), 0)::int AS ledger
          FROM "StockLevel" sl
          LEFT JOIN "InventoryMovement" m ON m."outletId" = sl."outletId" AND m."variantId" = sl."variantId"
          GROUP BY sl."outletId", sl."variantId", sl.quantity
          HAVING sl.quantity <> COALESCE(SUM(m.quantity), 0)`,
  },
  {
    name: "IMEI products: StockLevel = IN_STOCK units",
    sql: `SELECT sl."outletId", sl."variantId", sl.quantity, COUNT(u.id)::int AS units
          FROM "StockLevel" sl
          JOIN "ProductVariant" v ON v.id = sl."variantId"
          JOIN "Product" p ON p.id = v."productId" AND p.type = 'SERIALIZED'
          LEFT JOIN "StockUnit" u ON u."variantId" = sl."variantId" AND u."outletId" = sl."outletId" AND u.status = 'IN_STOCK'
          GROUP BY sl."outletId", sl."variantId", sl.quantity
          HAVING sl.quantity <> COUNT(u.id)`,
  },
  {
    name: "IN_STOCK units always have a StockLevel row",
    sql: `SELECT u."outletId", u."variantId", COUNT(*)::int AS units
          FROM "StockUnit" u
          LEFT JOIN "StockLevel" sl ON sl."outletId" = u."outletId" AND sl."variantId" = u."variantId"
          WHERE u.status = 'IN_STOCK' AND sl.id IS NULL
          GROUP BY u."outletId", u."variantId"`,
  },
  {
    name: "No negative stock",
    sql: `SELECT "outletId", "variantId", quantity FROM "StockLevel" WHERE quantity < 0`,
  },
  {
    name: "Transfers: received + lost + returned never exceeds what was sent",
    sql: `SELECT t.number, i.id AS "itemId", i.quantity, i."receivedQuantity", i."lostQuantity", i."returnedQuantity"
          FROM "StockTransferItem" i JOIN "StockTransfer" t ON t.id = i."transferId"
          WHERE i."receivedQuantity" + i."lostQuantity" + i."returnedQuantity" > i.quantity
             OR i."receivedQuantity" < 0 OR i."lostQuantity" < 0 OR i."returnedQuantity" < 0`,
  },
  {
    name: "IN_TRANSIT units are on an open transfer and not yet received / settled",
    sql: `SELECT u.id, u.imei, u."serialNumber"
          FROM "StockUnit" u
          WHERE u.status = 'IN_TRANSIT'
            AND NOT EXISTS (
              SELECT 1 FROM "StockTransferItem" i JOIN "StockTransfer" t ON t.id = i."transferId"
              WHERE i."stockUnitId" = u.id
                AND t.status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED')
                AND i.quantity - i."receivedQuantity" - i."lostQuantity" - i."returnedQuantity" > 0)`,
  },
  {
    name: "RESERVED units belong to an open customer order",
    sql: `SELECT u.id, u.imei, u."serialNumber", u."statusNote"
          FROM "StockUnit" u
          WHERE u.status = 'RESERVED'
            AND NOT EXISTS (
              SELECT 1 FROM "CustomerOrderItem" i JOIN "CustomerOrder" o ON o.id = i."orderId"
              WHERE i."stockUnitId" = u.id AND o.status = 'OPEN')`,
  },
  {
    name: "RETURNED units are on a supplier return (waiting, or credited / replaced)",
    sql: `SELECT u.id, u.imei, u."serialNumber"
          FROM "StockUnit" u
          WHERE u.status = 'RETURNED'
            AND NOT EXISTS (
              SELECT 1 FROM "SupplierReturnItem" i JOIN "SupplierReturn" r ON r.id = i."returnId"
              WHERE i."stockUnitId" = u.id
                AND (r.status = 'SENT' OR (r.status = 'SETTLED' AND i.outcome IN ('CREDIT', 'REPLACEMENT'))))`,
  },
  {
    name: "Quantity products set aside for open orders = HOLD − RELEASE in the ledger",
    sql: `WITH ledger AS (
            SELECT m."outletId", m."variantId", (-SUM(m.quantity))::int AS held
            FROM "InventoryMovement" m
            JOIN "ProductVariant" v ON v.id = m."variantId"
            JOIN "Product" p ON p.id = v."productId" AND p.type = 'NON_SERIALIZED'
            WHERE m."refType" = 'RESERVATION' AND m.type IN ('HOLD', 'RELEASE')
            GROUP BY m."outletId", m."variantId"
          ), orders AS (
            SELECT o."outletId", i."variantId", SUM(i."reservedQuantity")::int AS held
            FROM "CustomerOrderItem" i JOIN "CustomerOrder" o ON o.id = i."orderId"
            WHERE o.status = 'OPEN' AND i."reservedQuantity" > 0
            GROUP BY o."outletId", i."variantId"
          )
          SELECT COALESCE(l."outletId", o."outletId") AS "outletId", COALESCE(l."variantId", o."variantId") AS "variantId",
                 COALESCE(l.held, 0) AS ledger, COALESCE(o.held, 0) AS orders
          FROM ledger l FULL OUTER JOIN orders o ON o."outletId" = l."outletId" AND o."variantId" = l."variantId"
          WHERE COALESCE(l.held, 0) <> COALESCE(o.held, 0)`,
  },
  {
    name: "Sales: items add up to the sale total",
    sql: `SELECT s.number, s."totalCents", SUM(i."totalCents")::int AS items
          FROM "Sale" s JOIN "SaleItem" i ON i."saleId" = s.id
          GROUP BY s.id, s.number, s."totalCents"
          HAVING s."totalCents" <> SUM(i."totalCents")`,
  },
  {
    name: "Sales: payments add up to the sale total",
    sql: `SELECT s.number, s."totalCents", COALESCE(SUM(p."amountCents"), 0)::int AS paid
          FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId" = s.id
          GROUP BY s.id, s.number, s."totalCents"
          HAVING s."totalCents" <> COALESCE(SUM(p."amountCents"), 0)`,
  },
  {
    name: "Company invoices: still owed = on account − payments received − credit notes against the balance",
    sql: `SELECT s.number, s."balanceCents",
                 s."creditCents"
                   - COALESCE((SELECT SUM(a."amountCents") FROM "PaymentAllocation" a JOIN "CustomerPayment" cp ON cp.id = a."paymentId"
                               WHERE a."saleId" = s.id AND cp."voidedAt" IS NULL), 0)
                   - COALESCE((SELECT SUM(r."totalCents") FROM "Refund" r JOIN "PaymentMethod" m ON m.id = r."paymentMethodId"
                               WHERE r."saleId" = s.id AND m."isCredit"), 0) AS expected
          FROM "Sale" s
          WHERE s.kind = 'INVOICE'
            AND (s."balanceCents" < 0 OR s."balanceCents" <> s."creditCents"
                   - COALESCE((SELECT SUM(a."amountCents") FROM "PaymentAllocation" a JOIN "CustomerPayment" cp ON cp.id = a."paymentId"
                               WHERE a."saleId" = s.id AND cp."voidedAt" IS NULL), 0)
                   - COALESCE((SELECT SUM(r."totalCents") FROM "Refund" r JOIN "PaymentMethod" m ON m.id = r."paymentMethodId"
                               WHERE r."saleId" = s.id AND m."isCredit"), 0))`,
  },
  {
    name: "Customer payments: spread over invoices in full",
    sql: `SELECT cp.number, cp."amountCents", COALESCE(SUM(a."amountCents"), 0)::int AS allocated
          FROM "CustomerPayment" cp LEFT JOIN "PaymentAllocation" a ON a."paymentId" = cp.id
          GROUP BY cp.id, cp.number, cp."amountCents"
          HAVING cp."amountCents" <> COALESCE(SUM(a."amountCents"), 0)`,
  },
  {
    name: "Stocktakes: a count in progress holds its outlet, a closed one does not",
    sql: `SELECT number, status, "outletId", "countingOutletId" FROM "Stocktake"
          WHERE (status = 'COUNTING' AND ("countingOutletId" IS NULL OR "countingOutletId" <> "outletId"))
             OR (status <> 'COUNTING' AND "countingOutletId" IS NOT NULL)`,
  },
];

runCli(async () => {
  const { values } = parseArgs({ options: { tenant: { type: "string", default: "demo" } } });
  await assertDatabaseReachable(requireEnv("CONTROL_DATABASE_URL"));
  const slug = values.tenant ?? "demo";
  const tenant = await resolveTenantBySlug(slug);
  if (!tenant) throw new Error(`Tenant "${slug}" not found`);
  const db = getTenantDb(tenant.dbName);
  let problems = 0;
  for (const check of CHECKS) {
    const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(check.sql);
    if (rows.length === 0) {
      console.log(`✔ ${check.name}`);
    } else {
      problems += rows.length;
      console.log(`✖ ${check.name}: ${rows.length} problem(s)`);
      console.table(rows.slice(0, 20));
    }
  }
  if (problems > 0) throw new Error(`${problems} inventory problem(s) found`);
  console.log("\nAll inventory checks passed.");
});
