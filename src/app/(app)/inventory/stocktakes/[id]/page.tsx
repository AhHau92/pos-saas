import type { Metadata } from "next";
import { StocktakeScreen } from "@/components/inventory/stocktake-screen";
import { NoAccess } from "@/components/no-access";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { worksAt } from "@/lib/service-context";
import { getStocktakeDetail } from "@/modules/inventory";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Stocktake" };

export default async function StocktakePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  const canCount = can(ctx.access, "inventory.count");
  const canManage = can(ctx.access, "inventory.adjust");
  if (!canCount && !canManage) return <NoAccess />;
  const { id } = await params;
  const [st, profile] = await Promise.all([getStocktakeDetail(ctx.db, id, { showExpected: canManage }), getBusinessProfile(ctx.db)]);
  if (!worksAt(ctx, st.outletId)) return <NoAccess />;
  return (
    <StocktakeScreen
      st={st}
      currency={profile.currency}
      canCount={canCount}
      canManage={canManage}
      canCancel={canManage || st.createdById === ctx.userId}
    />
  );
}
