/**
 * Permissions. A role (Settings → Roles) is a list of these keys; the Owner role has all of them.
 * Enforced in the service layer (assertCan) and used by the UI to hide actions.
 * Pure module — safe in client components.
 */

type Who = "everyone" | "managers" | "owner";
type PermissionDef = {
  group: string;
  label: string;
  /** Which of the starting roles (Manager / Cashier) have it */
  starts: Who;
  /** Never given to other roles: only owners (users / roles, outlets, settings) */
  ownerOnly?: boolean;
  /**
   * Added after shops were already running: existing roles get it once (tenants:sync) when they have this
   * permission — e.g. a role that can operate the drawer can also record expenses. See grantNewPermissions.
   */
  like?: string;
};

export const PERMISSION_DEFS = {
  "pos.sell": { group: "Selling", label: "Sell at the POS", starts: "everyone" },
  "sales.view": { group: "Selling", label: "See sales and receipts (reprint, email, WhatsApp)", starts: "everyone" },
  "sales.refund": { group: "Selling", label: "Refund sales", starts: "managers" },
  "customers.manage": { group: "Selling", label: "Add and edit customers", starts: "everyone" },
  /** B2B: see invoices to company customers and what they owe */
  "invoices.view": { group: "Company invoices (B2B)", label: "See company invoices and what customers owe", starts: "managers", like: "reports.view" },
  /** B2B: issue invoices (wholesale, on credit), company customers, payments received */
  "invoices.manage": {
    group: "Company invoices (B2B)",
    label: "Issue company invoices, company customers, record their payments",
    starts: "managers",
    like: "purchasing.manage",
  },
  /** Take deposits / reserve phones; collect them at the POS */
  "orders.create": { group: "Reservations & pre-orders", label: "Take reservations / pre-orders and deposits, collect them at the POS", starts: "everyone" },
  /** Cancel an order: refund or keep the deposit (manager decides) */
  "orders.cancel": { group: "Reservations & pre-orders", label: "Cancel them (refund or keep the deposit)", starts: "managers" },
  /** Buy used devices from customers (buy-back or trade-in towards a sale) */
  "tradeins.create": { group: "Trade-ins", label: "Buy used devices (buy-back or trade-in)", starts: "everyone" },
  "tradeins.view": { group: "Trade-ins", label: "See trade-ins", starts: "everyone" },
  /** See a seller's full ID number (others see only the last 4 characters) */
  "tradeins.viewIdentity": { group: "Trade-ins", label: "See the seller's full ID number", starts: "managers" },
  /** Take in repairs, update them, collect them at the POS */
  "repairs.manage": { group: "Repairs", label: "Take in and update repairs, collect them at the POS", starts: "everyone" },
  "repairs.viewCost": { group: "Repairs", label: "See repair costs and profit", starts: "managers" },
  /** Cancel a repair job (device handed back unpaid) */
  "repairs.cancel": { group: "Repairs", label: "Cancel a repair job", starts: "managers" },
  /** Open / close the outlet's cash drawer and record cash in / out */
  "cash.operate": { group: "Cash drawer", label: "Open and close the drawer, cash in / out", starts: "everyone" },
  "cash.view": { group: "Cash drawer", label: "See the drawer and its history", starts: "everyone" },
  /** See the expected cash before counting (others count blind when the setting is on) */
  "cash.viewExpected": { group: "Cash drawer", label: "See the expected cash before counting", starts: "managers" },
  /** Record shop expenses (Lalamove, stationery …) at their outlets, with receipt photos */
  "expenses.record": { group: "Expenses", label: "Record shop expenses (with receipt photos)", starts: "everyone", like: "cash.operate" },
  /** Edit / void expenses, expense categories */
  "expenses.manage": { group: "Expenses", label: "Edit and void expenses, expense categories", starts: "managers", like: "cash.viewExpected" },
  "products.view": { group: "Products & stock", label: "See products", starts: "everyone" },
  "products.manage": { group: "Products & stock", label: "Add and edit products, brands and categories", starts: "managers" },
  "inventory.view": { group: "Products & stock", label: "See stock (every outlet) and IMEI history", starts: "everyone" },
  "inventory.adjust": { group: "Products & stock", label: "Stock adjustments and IMEI status changes", starts: "managers" },
  /** Stocktake: start a count, scan IMEIs, count accessories (completing it needs inventory.adjust) */
  "inventory.count": { group: "Products & stock", label: "Count stock (stocktake: scan IMEIs, count accessories)", starts: "everyone", like: "inventory.view" },
  "purchasing.view": { group: "Purchasing & transfers", label: "See purchase orders and suppliers", starts: "managers" },
  "purchasing.manage": { group: "Purchasing & transfers", label: "Order and receive stock", starts: "managers" },
  "transfers.view": { group: "Purchasing & transfers", label: "See transfers", starts: "everyone" },
  "transfers.manage": { group: "Purchasing & transfers", label: "Send stock to other outlets", starts: "managers" },
  "transfers.receive": { group: "Purchasing & transfers", label: "Receive transfers", starts: "everyone" },
  "reports.view": { group: "Reports", label: "Reports, profit and dashboard totals", starts: "managers" },
  /** Import products, opening stock and customers from Excel */
  "data.import": { group: "Settings", label: "Import from Excel", starts: "owner" },
  "outlets.manage": { group: "Settings", label: "Outlets", starts: "owner", ownerOnly: true },
  "users.manage": { group: "Settings", label: "Users and roles", starts: "owner", ownerOnly: true },
  "settings.manage": { group: "Settings", label: "Shop settings, companies, payment methods", starts: "owner", ownerOnly: true },
} as const satisfies Record<string, PermissionDef>;

export type Permission = keyof typeof PERMISSION_DEFS;
export const PERMISSIONS = Object.keys(PERMISSION_DEFS) as Permission[];

export function isPermission(key: string): key is Permission {
  return Object.prototype.hasOwnProperty.call(PERMISSION_DEFS, key);
}

/** Permissions added later, with the permission an existing role must have to get them (tenants:sync, once) */
export const NEW_PERMISSIONS: { permission: Permission; like: Permission }[] = (Object.entries(PERMISSION_DEFS) as [Permission, PermissionDef][])
  .filter(([, def]) => def.like && isPermission(def.like))
  .map(([permission, def]) => ({ permission, like: def.like as Permission }));

/** Permissions the owner can give to a role (the owner-only ones never leave the Owner role) */
export const ASSIGNABLE_PERMISSIONS = PERMISSIONS.filter((p) => !(PERMISSION_DEFS[p] as PermissionDef).ownerOnly);

/** For the role editor: permissions in groups, in the order above */
export const PERMISSION_GROUPS: { name: string; permissions: Permission[] }[] = PERMISSIONS.reduce<{ name: string; permissions: Permission[] }[]>(
  (groups, p) => {
    const name = PERMISSION_DEFS[p].group;
    const group = groups.find((g) => g.name === name);
    if (group) group.permissions.push(p);
    else groups.push({ name, permissions: [p] });
    return groups;
  },
  [],
);

/** What the signed-in user may do. Plain data, so pages can pass it to client components. */
export type Access = { owner: boolean; permissions: readonly Permission[] };

export const OWNER_ACCESS: Access = { owner: true, permissions: [] };
export const NO_ACCESS: Access = { owner: false, permissions: [] };

export function accessOf(role: { isOwner: boolean; permissions: readonly string[] } | null | undefined): Access {
  if (!role) return NO_ACCESS;
  if (role.isOwner) return OWNER_ACCESS;
  return { owner: false, permissions: role.permissions.filter(isPermission).filter((p) => ASSIGNABLE_PERMISSIONS.includes(p)) };
}

export function can(access: Access | null | undefined, permission: Permission): boolean {
  if (!access) return false;
  return access.owner || access.permissions.includes(permission);
}

/** Permissions whose work shows costs: reports / profit, purchasing, stock adjustments, repair costs */
const COST_PERMISSIONS: readonly Permission[] = ["reports.view", "purchasing.view", "purchasing.manage", "inventory.adjust", "repairs.viewCost"];

/**
 * May this person receive costs from searches and lookups (product search, IMEI lookup, units at an outlet)? Everyone
 * else — e.g. the default Cashier — gets cost 0, so costs never reach their browser. Screens decide what they show
 * themselves (mostly `reports.view`).
 */
export function canSeeCosts(access: Access | null | undefined): boolean {
  return COST_PERMISSIONS.some((p) => can(access, p));
}

/** Rows with their cost set to 0 for people who may not see costs (`canSeeCosts`). */
export function withoutCosts<T extends { costCents: number }>(access: Access | null | undefined, rows: T[]): T[] {
  return canSeeCosts(access) ? rows : rows.map((row) => ({ ...row, costCents: 0 }));
}

const startsWith = (who: Who): Permission[] =>
  ASSIGNABLE_PERMISSIONS.filter((p) => {
    const starts = PERMISSION_DEFS[p].starts as Who;
    return who === "managers" ? starts !== "owner" : starts === "everyone";
  });

/** Roles every shop starts with (the owner can change Manager / Cashier and add more) */
export const DEFAULT_ROLES: { name: string; description: string; isOwner: boolean; permissions: Permission[]; legacy: "OWNER" | "MANAGER" | "CASHIER" }[] = [
  { name: "Owner", description: "Everything, at every outlet", isOwner: true, permissions: [], legacy: "OWNER" },
  { name: "Manager", description: "Runs an outlet: refunds, stock, purchasing, reports", isOwner: false, permissions: startsWith("managers"), legacy: "MANAGER" },
  { name: "Cashier", description: "Sells, takes repairs, deposits and trade-ins", isOwner: false, permissions: startsWith("everyone"), legacy: "CASHIER" },
];
