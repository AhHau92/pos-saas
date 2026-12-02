import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import { getExpenseDetail, listExpenseCategories, MAX_RECEIPTS_PER_EXPENSE } from "@/modules/expenses";
import { getBusinessProfile } from "@/modules/settings";
import { AddReceiptPhotos, ExpenseManageButtons, RemovePhotoButton } from "./expense-actions";

export const metadata: Metadata = { title: "Expense" };

export default async function ExpensePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  const canRecord = can(ctx.access, "expenses.record");
  const canManage = can(ctx.access, "expenses.manage");
  if (!canRecord && !canManage) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, e, categories] = await Promise.all([getBusinessProfile(ctx.db), getExpenseDetail(ctx.db, id), listExpenseCategories(ctx.db)]);
  if (!worksAt(ctx, e.outletId)) return <NoAccess />;
  const money = (c: number) => formatMoney(c, profile.currency);
  const voided = e.voidedAt !== null;
  const voidBlockedReason =
    e.drawer && !e.drawer.open
      ? `It was paid from drawer ${e.drawer.number}, which is closed now. If the cash came back, record it as Cash in on the cash drawer.`
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/expenses" className="text-indigo-600 hover:underline">
            ← Expenses
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {e.number} {voided ? <Badge tone="red">Voided</Badge> : null}
          </span>
        }
        description={`${e.outletCode} · ${e.category} · ${money(e.amountCents)}`}
        actions={
          canManage && !voided ? (
            <ExpenseManageButtons
              expenseId={e.id}
              number={e.number}
              categories={categories.map((c) => ({ id: c.id, name: c.name }))}
              categoryId={e.categoryId}
              description={e.description}
              payee={e.payee}
              voidBlockedReason={voidBlockedReason}
            />
          ) : null
        }
      />
      {firstParam(sp.saved) === "1" ? <Alert tone="green">Expense saved.</Alert> : null}
      {firstParam(sp.photos) === "failed" ? <Alert tone="amber">The expense is saved, but a photo could not be uploaded — add it again below.</Alert> : null}
      {voided ? (
        <Alert tone="amber">
          Voided {e.voidedAt ? formatDateTime(e.voidedAt) : ""} by {e.voidedBy ?? "—"}: {e.voidReason}
          {e.isCash ? " — the cash was put back into the drawer." : ""}
        </Alert>
      ) : null}
      <Card>
        <DetailList
          items={[
            { label: "What for", value: e.description },
            { label: "Category", value: e.category },
            { label: "Paid to", value: e.payee ?? "—" },
            { label: "Amount", value: money(e.amountCents) },
            {
              label: "Paid by",
              value: e.drawer ? (
                <span>
                  {e.methodName} · from drawer{" "}
                  <Link href={`/cash/${e.drawer.id}`} className="text-indigo-600 hover:underline">
                    {e.drawer.number}
                  </Link>
                </span>
              ) : (
                e.methodName
              ),
            },
            { label: "Date paid", value: formatDateTime(e.spentAt) },
            { label: "Outlet", value: `${e.outletCode} · ${e.outletName}` },
            { label: "Recorded by", value: `${e.createdBy} · ${formatDateTime(e.createdAt)}` },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Receipt photos" description={e.receipts.length === 0 ? "No photo yet" : undefined} />
        <div className="space-y-4 px-5 py-4">
          {e.receipts.length > 0 ? (
            <div className="flex flex-wrap gap-4">
              {e.receipts.map((r) => (
                <div key={r.id} className="w-40">
                  <a href={`/api/expenses/${e.id}/receipts/${r.id}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/expenses/${e.id}/receipts/${r.id}`}
                      alt={`Receipt for ${e.number}`}
                      className="h-40 w-40 rounded-md border border-slate-200 object-cover"
                    />
                  </a>
                  <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                    <span>{r.createdBy}</span>
                    {canManage || r.createdById === ctx.userId ? <RemovePhotoButton expenseId={e.id} receiptId={r.id} /> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {canRecord && !voided && e.receipts.length < MAX_RECEIPTS_PER_EXPENSE ? (
            <AddReceiptPhotos expenseId={e.id} room={MAX_RECEIPTS_PER_EXPENSE - e.receipts.length} />
          ) : null}
        </div>
      </Card>
    </div>
  );
}
