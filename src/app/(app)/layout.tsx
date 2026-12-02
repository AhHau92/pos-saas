import type { ReactNode } from "react";
import { AppShell, type NavItem } from "@/components/shell/app-shell";
import { requireTenantContext } from "@/lib/auth/context";
import { can, type Access } from "@/lib/auth/permissions";
import { getOpenOrderCounts } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

function buildNav(access: Access): NavItem[] {
  const nav: NavItem[] = [{ href: "/dashboard", label: "Dashboard", icon: "dashboard" }];
  if (can(access, "pos.sell")) nav.push({ href: "/pos", label: "POS", icon: "pos" });
  if (can(access, "sales.view")) nav.push({ href: "/sales", label: "Sales", icon: "receipt" });
  if (can(access, "invoices.view")) nav.push({ href: "/invoices", label: "Company invoices", icon: "receipt" });
  if (can(access, "orders.create")) {
    // two separate lists; the badge = how many are still open at this outlet
    nav.push({ href: "/reservations", label: "Reservations", icon: "bookmark", countKey: "reservations" });
    nav.push({ href: "/pre-orders", label: "Pre-orders", icon: "clock", countKey: "preorders" });
  }
  if (can(access, "repairs.manage")) nav.push({ href: "/repairs", label: "Repairs", icon: "wrench" });
  if (can(access, "cash.view")) nav.push({ href: "/cash", label: "Cash drawer", icon: "cash" });
  if (can(access, "expenses.record") || can(access, "expenses.manage")) nav.push({ href: "/expenses", label: "Expenses", icon: "wallet" });
  if (can(access, "tradeins.view")) nav.push({ href: "/trade-ins", label: "Trade-ins", icon: "phone" });
  if (can(access, "customers.manage")) nav.push({ href: "/customers", label: "Customers", icon: "users" });
  if (can(access, "products.view")) {
    nav.push({
      href: "/products",
      label: "Products",
      icon: "box",
      children: [
        { href: "/products", label: "Products" },
        { href: "/products/brands", label: "Brands" },
        { href: "/products/categories", label: "Categories" },
      ],
    });
  }
  if (can(access, "inventory.view") || can(access, "inventory.count")) {
    const children: { href: string; label: string }[] = [];
    if (can(access, "inventory.view")) {
      children.push({ href: "/inventory", label: "Stock by outlet" });
      children.push({ href: "/inventory/units", label: "IMEI / Serial" });
      children.push({ href: "/inventory/movements", label: "Stock ledger" });
    }
    if (can(access, "inventory.count") || can(access, "inventory.adjust")) children.push({ href: "/inventory/stocktakes", label: "Stocktakes" });
    if (can(access, "inventory.adjust")) children.push({ href: "/inventory/adjustments", label: "Adjustments" });
    nav.push({ href: children[0].href, label: "Inventory", icon: "layers", children });
  }
  if (can(access, "purchasing.view")) {
    nav.push({
      href: "/purchasing/orders",
      label: "Purchasing",
      icon: "truck",
      children: [
        { href: "/purchasing/orders", label: "Purchase orders" },
        { href: "/purchasing/returns", label: "Supplier returns" },
        { href: "/purchasing/suppliers", label: "Suppliers" },
      ],
    });
  }
  if (can(access, "transfers.view")) nav.push({ href: "/transfers", label: "Transfers", icon: "transfer" });
  if (can(access, "reports.view")) nav.push({ href: "/reports", label: "Reports", icon: "chart" });
  const settings: { href: string; label: string }[] = [];
  if (can(access, "settings.manage")) settings.push({ href: "/settings", label: "Business profile" });
  if (can(access, "outlets.manage")) settings.push({ href: "/settings/outlets", label: "Outlets" });
  if (can(access, "settings.manage")) settings.push({ href: "/settings/companies", label: "Companies" });
  if (can(access, "users.manage")) {
    settings.push({ href: "/settings/users", label: "Users" });
    settings.push({ href: "/settings/roles", label: "Roles" });
  }
  if (can(access, "settings.manage")) settings.push({ href: "/settings/payment-methods", label: "Payment methods" });
  if (can(access, "data.import")) settings.push({ href: "/settings/import", label: "Import from Excel" });
  if (settings.length > 0) nav.push({ href: settings[0].href, label: "Settings", icon: "settings", children: settings });
  return nav;
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await requireTenantContext();
  const [profile, counts] = await Promise.all([
    getBusinessProfile(ctx.db),
    can(ctx.access, "orders.create") ? getOpenOrderCounts(ctx.db, ctx.outletId) : Promise.resolve({}),
  ]);
  return (
    <AppShell
      appName={process.env.NEXT_PUBLIC_APP_NAME || "Phone POS"}
      tenantName={profile.name}
      user={{ name: ctx.user.name, roleName: ctx.user.roleName ?? "" }}
      outlet={ctx.outlet}
      outlets={ctx.outlets}
      nav={buildNav(ctx.access)}
      counts={counts}
    >
      {children}
    </AppShell>
  );
}
