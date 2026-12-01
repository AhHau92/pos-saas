/**
 * Data fixes that go with a schema change. v1 applies the schema with `prisma db push` (no migration files),
 * so `npm run tenants:sync` runs these after each tenant's push. Every step must be safe to run again.
 */
import type { TenantDb } from "@/lib/db/tenant";
import { backfillOrderItems, classifyOrderKinds } from "@/modules/sales";

export async function runTenantDataMigrations(db: TenantDb): Promise<string[]> {
  const done: string[] = [];
  // Dec 2026: orders with several items — old single-item orders get their item row
  const orders = await backfillOrderItems(db);
  if (orders > 0) done.push(`${orders} old order(s) moved to order items`);
  // Dec 2026: reservations and pre-orders are separate — older orders still waiting for an item are pre-orders
  const preorders = await classifyOrderKinds(db);
  if (preorders > 0) done.push(`${preorders} order(s) marked as pre-orders`);
  return done;
}
