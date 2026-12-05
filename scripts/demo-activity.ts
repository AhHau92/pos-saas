/**
 * Adds about a month of made-up shop activity to the DEMO shop (deliveries, sales, buy-backs, repairs, refunds, exchanges, supplier returns, an open
 * reservation and pre-order) so the dashboard and reports have something to show. See scripts/lib/demo-activity.ts.
 *   npm run demo:activity                    (shop "demo", the last 30 days)
 *   npm run demo:activity -- --days 60
 *   npm run demo:activity -- --again         (add another round on top)
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { getTenantDb } from "@/lib/db/tenant";
import { formatMoney } from "@/lib/money";
import { resolveTenantBySlug } from "@/modules/tenant";
import { requireEnv, runCli } from "./lib/cli";
import { addDemoActivity, DEMO_ACTIVITY_NOTE } from "./lib/demo-activity";
import { assertDatabaseReachable } from "./lib/env";

runCli(async () => {
  const { values } = parseArgs({
    options: {
      tenant: { type: "string", default: "demo" },
      days: { type: "string", default: "30" },
      again: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
    },
  });
  const days = Number(values.days);
  if (!Number.isInteger(days) || days < 7 || days > 120) throw new Error("--days must be a whole number from 7 to 120");
  const slug = values.tenant ?? "demo";
  if (slug !== "demo" && !values.force) {
    throw new Error(`This adds made-up sales, customers and stock to "${slug}". It is meant for the demo shop only (add --force if you really want it).`);
  }
  await assertDatabaseReachable(requireEnv("CONTROL_DATABASE_URL"));
  const tenant = await resolveTenantBySlug(slug);
  if (!tenant || tenant.status !== "ACTIVE") throw new Error(`Shop "${slug}" not found or not active`);
  const db = getTenantDb(tenant.dbName);

  const already = await db.sale.count({ where: { notes: DEMO_ACTIVITY_NOTE } });
  if (already > 0 && !values.again) {
    console.log(`Demo activity is already in ${tenant.slug} (${already} demo sales). To add another round: npm run demo:activity -- --again`);
    return;
  }

  console.log(`Adding ${days} days of demo activity to ${tenant.slug} …`);
  const started = Date.now();
  const s = await addDemoActivity(db, { days, log: (line) => console.log(line) });
  const profile = await db.businessProfile.findFirst({ select: { currency: true } });
  console.log("");
  console.log(`✔ Done in ${Math.round((Date.now() - started) / 1000)}s — ${s.from} to ${s.to}, outlets ${s.outlets.join(", ")}`);
  if (s.addedProducts.length > 0) console.log(`  new product: ${s.addedProducts.join(", ")}`);
  console.log(`  ${s.deliveries} deliveries · ${s.sales} sales (${formatMoney(s.salesCents, profile?.currency ?? "SGD")}) · ${s.buyBacks} buy-backs`);
  console.log(
    `  ${s.repairs} repair jobs (${s.repairsCollected} collected and paid, the rest still open) · ${s.refunds} refunds · ${s.exchanges} exchanges`,
  );
  if (s.supplierReturns > 0) console.log(`  ${s.supplierReturns} supplier returns (Purchasing → Supplier returns)`);
  if (s.invoices.length > 0) console.log(`  company invoices: ${s.invoices.join(", ")} (Company invoices)`);
  if (s.invoiceCostsEntered.length > 0 || s.waitingForInvoice.length > 0) {
    const before = [
      ...s.invoiceCostsEntered.map((n) => `${n} (invoice costs entered later)`),
      ...s.waitingForInvoice.map((n) => `${n} (still waiting — No cost)`),
    ];
    console.log(`  goods before the invoice: ${before.join(", ")} (Purchasing → Purchase orders)`);
  }
  if (s.expenses > 0) console.log(`  ${s.expenses} expenses (Expenses), ${formatMoney(s.expensesCents, profile?.currency ?? "SGD")}`);
  if (s.orders.length > 0) console.log(`  open today: ${s.orders.join(", ")}`);
  console.log("\nOpen Reports and choose Last 30 days (or All dates). Check stock with: npm run inventory:check");
});
