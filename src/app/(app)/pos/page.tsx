import type { Metadata } from "next";
import Link from "next/link";
import { OpenDrawerForm } from "@/components/cash/open-drawer-form";
import { NoAccess } from "@/components/no-access";
import { PosTerminal } from "@/components/pos/pos-terminal";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { isMailConfigured } from "@/lib/mail";
import { getOutletTax } from "@/modules/outlets";
import { formatDateTime } from "@/lib/time";
import { getCashDrawer, listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "POS" };

export default async function PosPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "pos.sell")) return <NoAccess />;
  const [profile, methods, drawer] = await Promise.all([
    getBusinessProfile(ctx.db),
    listPaymentMethods(ctx.db),
    getCashDrawer(ctx.db, ctx.outletId),
  ]);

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
      {drawer.open ? (
        <div className="-mb-2 flex justify-end text-xs text-slate-500">
          <Link href="/cash" className="hover:text-indigo-600 hover:underline">
            Cash drawer {drawer.open.number} · open since {formatDateTime(drawer.open.openedAt)} · cash in / out, close →
          </Link>
        </div>
      ) : null}
      <PosTerminal
        key={ctx.outletId}
        currency={profile.currency}
        taxName={profile.taxName}
        taxRateBps={tax.taxRateBps}
        taxInclusive={tax.taxInclusive}
        outletLabel={`${ctx.outlet.code} · ${ctx.outlet.name}`}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name, isCash: m.isCash }))}
        mailEnabled={isMailConfigured()}
        canTradeIn={can(ctx.role, "tradeins.create")}
        tradeInRules={{ requireSellerId: profile.tradeInRequireSellerId, requirePoliceCheck: profile.tradeInRequirePoliceCheck }}
      />
    </div>
  );
}
