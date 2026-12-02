/**
 * Data fixes that go with a schema change. v1 applies the schema with `prisma db push` (no migration files),
 * so `npm run tenants:sync` runs these after each tenant's push. Every step must be safe to run again.
 */
import type { TenantDb } from "@/lib/db/tenant";
import { backfillOrderItems, backfillSalespeople, classifyOrderKinds } from "@/modules/sales";
import { grantNewPermissions, migrateUsersToRoles } from "@/modules/users";
import { migrateCashExpenses } from "@/modules/expenses";

export async function runTenantDataMigrations(db: TenantDb): Promise<string[]> {
  const done: string[] = [];
  // Dec 2026: orders with several items — old single-item orders get their item row
  const orders = await backfillOrderItems(db);
  if (orders > 0) done.push(`${orders} old order(s) moved to order items`);
  // Dec 2026: reservations and pre-orders are separate — older orders still waiting for an item are pre-orders
  const preorders = await classifyOrderKinds(db);
  if (preorders > 0) done.push(`${preorders} order(s) marked as pre-orders`);
  // Dec 2026: editable roles + outlets per user + login IDs — every user gets a role, outlets and a login ID
  const users = await migrateUsersToRoles(db);
  if (users.roles > 0) done.push(`${users.roles} user(s) given a role and outlets`);
  if (users.usernames > 0) done.push(`${users.usernames} login ID(s) created`);
  // Dec 2026: "Sold by" per sale line — older lines are credited to the cashier
  const lines = await backfillSalespeople(db);
  if (lines > 0) done.push(`${lines} sale line(s) credited to their cashier`);
  // Dec 2026: new permissions (expenses) — existing roles get them once, like the similar permission they have
  const roles = await grantNewPermissions(db);
  if (roles > 0) done.push(`${roles} role(s) given the new permissions (expenses)`);
  // Dec 2026: Expenses — older "Cash out · Shop expense / Delivery" become cash expenses
  const expenses = await migrateCashExpenses(db);
  if (expenses > 0) done.push(`${expenses} cash-drawer expense(s) moved to Expenses`);
  return done;
}
