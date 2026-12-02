import type { Metadata } from "next";
import { OpenDrawerForm } from "@/components/cash/open-drawer-form";
import { NoAccess } from "@/components/no-access";
import { PosTerminal } from "@/components/pos/pos-terminal";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { isMailConfigured } from "@/lib/mail";
import { getOutletTax } from "@/modules/outlets";
import { formatDateTime } from "@/lib/time";
import { firstParam, type SearchParams } from "@/lib/page";
import { getCashDrawer, getOrderForPos, getRepairForPos, listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { listSalespeople } from "@/modules/users";

export const metadata: Metadata = { title: "POS" };

export default async function PosPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  const sp = await searchParams;
  const orderId = firstParam(sp.order);
  const repairId = firstParam(sp.repair);
  // ?exchange=<receipt no. or IMEI> : start an exchange ("Exchange at the POS" on a sale)
  const exchangeQuery = firstParam(sp.exchange)?.trim() || null;
  if (!can(ctx.access, "pos.sell")) return <NoAccess />;
  const [profile, methods, drawer, staff] = await Promise.all([
    getBusinessProfile(ctx.db),
    listPaymentMethods(ctx.db),
    getCashDrawer(ctx.db, ctx.outletId),
    listSalespeople(ctx.db, ctx.outletId),
  ]);
  // "Sold by": staff of this outlet (the signed-in user first, as the default)
  const salespeople = [
    { id: ctx.userId, name: ctx.user.name },
    ...staff.filter((p) => p.id !== ctx.userId),
  ];
  // ?order=… : collect a customer order (its deposit is applied)
  const collecting = orderId && can(ctx.access, "orders.create") ? await getOrderForPos(ctx.db, orderId, ctx.outletId) : null;
  // ?repair=… : collect a repair job (its charge is one line)
  const collectingRepair = repairId && can(ctx.access, "repairs.manage") ? await getRepairForPos(ctx.db, repairId, ctx.outletId) : null;

  // Cash drawer must be opened (opening balance counted) before selling — Settings → Cash drawer
  if (profile.cashRequireOpenDrawer && !drawer.open) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card>
          <CardHeader
            title={`Open the cash drawer · ${ctx.outlet.code} ${ctx.outlet.name}`}
            description="Count the cash in the drawer first. The POS opens after that."
          />
          <div className="px-5 py-4">
            <OpenDrawerForm
              currency={profile.currency}
              suggestedOpeningCents={drawer.suggestedOpeningCents}
              lastClosedLabel={drawer.lastClosedAt ? formatDateTime(drawer.lastClosedAt) : null}
            />
          </div>
        </Card>
      </div>
    );
  }

  // GST of the company this outlet trades as (an outlet of a non-registered company charges no GST)
  const tax = await getOutletTax(ctx.db, ctx.outletId, profile);
  return (
    <div className="space-y-4">
      {methods.length === 0 ? <Alert tone="amber">No payment methods are active. Ask the owner to add one in Settings.</Alert> : null}
      {collecting?.problem ? <Alert tone="amber">{collecting.problem}</Alert> : null}
      {collectingRepair?.problem ? <Alert tone="amber">{collectingRepair.problem}</Alert> : null}
      <PosTerminal
        key={`${ctx.outletId}-${collecting?.order?.id ?? ""}-${collectingRepair?.repair?.id ?? ""}-${exchangeQuery ?? ""}`}
        currency={profile.currency}
        taxName={profile.taxName}
        taxRateBps={tax.taxRateBps}
        taxInclusive={tax.taxInclusive}
        outletLabel={`${ctx.outlet.code} · ${ctx.outlet.name}`}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name, isCash: m.isCash }))}
        mailEnabled={isMailConfigured()}
        canTradeIn={can(ctx.access, "tradeins.create")}
        tradeInRules={{ requireSellerId: profile.tradeInRequireSellerId, requirePoliceCheck: profile.tradeInRequirePoliceCheck }}
        drawerLabel={drawer.open ? `${drawer.open.number} · since ${formatDateTime(drawer.open.openedAt)}` : null}
        order={collecting?.order ?? null}
        repair={collectingRepair?.repair ?? null}
        salespeople={salespeople}
        canExchange={can(ctx.access, "sales.refund")}
        initialExchangeQuery={exchangeQuery}
      />
    </div>
  );
}
