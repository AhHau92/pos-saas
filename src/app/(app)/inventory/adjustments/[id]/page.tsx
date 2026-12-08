import type { Metadata } from "next";
import Link from "next/link";
import { AdjustmentCostsButton } from "@/components/costs/adjustment-costs-button";
import { NoAccess } from "@/components/no-access";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import { listCostCorrections, stockInLines } from "@/modules/costs";
import { ADJUSTMENT_REASON_LABELS, getAdjustmentDetail, MOVEMENT_TYPE_LABELS, type AdjustmentReasonValue } from "@/modules/inventory";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Stock adjustment" };

export default async function AdjustmentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "inventory.adjust")) return <NoAccess />;
  const { id } = await params;
  const [adjustment, profile] = await Promise.all([getAdjustmentDetail(ctx.db, id), getBusinessProfile(ctx.db)]);
  if (!worksAt(ctx, adjustment.outletId)) return <NoAccess />;
  const money = (c: number) => formatMoney(c, profile.currency);
  const showCost = can(ctx.access, "reports.view");
  const [lines, corrections] = showCost ? await Promise.all([stockInLines(ctx.db, adjustment.id), listCostCorrections(ctx.db, { adjustmentId: adjustment.id })]) : [[], []];
  // the cost each stock-in line has now (after corrections), by `${variantId}|${cost it came in with}`
  const nowCost = new Map(lines.map((l) => [l.key, l.costCents]));
  const canCorrect = showCost && lines.length > 0;
  const zeroCost = lines.some((l) => l.costCents === 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={adjustment.number}
        description={`${ADJUSTMENT_REASON_LABELS[adjustment.reason as AdjustmentReasonValue] ?? adjustment.reason} · ${adjustment.outletCode} · ${formatDateTime(adjustment.at)} · by ${adjustment.user}`}
        actions={
          canCorrect ? (
            <AdjustmentCostsButton adjustmentId={adjustment.id} adjustmentNo={adjustment.number} lines={lines} currency={profile.currency} />
          ) : null
        }
      />
      {canCorrect && zeroCost ? (
        <Alert tone="amber">Some items came in at cost 0. If that is not right, use <strong>Correct costs</strong> — until then their profit is wrong.</Alert>
      ) : null}
      <Card>
        <DetailList
          items={[
            { label: "Reason", value: ADJUSTMENT_REASON_LABELS[adjustment.reason as AdjustmentReasonValue] ?? adjustment.reason },
            { label: "Outlet", value: adjustment.outletCode },
            { label: "Note", value: adjustment.note ?? "—" },
            ...(adjustment.stocktake
              ? [
                  {
                    label: "Stocktake",
                    value: (
                      <Link href={`/inventory/stocktakes/${adjustment.stocktake.id}`} className="text-indigo-600 hover:underline">
                        {adjustment.stocktake.number}
                      </Link>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="What it did" description="Every line of the stock ledger made by this adjustment" />
        <Table>
          <thead>
            <tr>
              <Th>Type</Th>
              <Th>Item</Th>
              <Th className="text-right">Qty</Th>
              {showCost ? <Th className="text-right">Cost each</Th> : null}
              <Th>IMEI / serial</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {adjustment.lines.map((l) => {
              const variantKey = l.key.split("|")[1];
              const corrected = l.type === "ADJUSTMENT_IN" && l.unitCostCents !== null ? nowCost.get(`${variantKey}|${l.unitCostCents}`) : undefined;
              return (
                <tr key={l.key}>
                  <Td>
                    <Badge tone={l.quantity > 0 ? "green" : l.quantity < 0 ? "red" : "gray"}>{MOVEMENT_TYPE_LABELS[l.type] ?? l.type}</Badge>
                  </Td>
                  <Td>
                    <div className="font-medium">{l.label}</div>
                    <div className="text-xs text-slate-500">{l.sku}</div>
                    {showCost && l.notes.length > 0 ? <div className="text-xs text-slate-500">{l.notes.join(" · ")}</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{l.quantity > 0 ? `+${l.quantity}` : l.quantity === 0 ? "—" : l.quantity}</Td>
                  {showCost ? (
                    <Td className="text-right tabular-nums">
                      {l.unitCostCents === null ? (
                        "—"
                      ) : corrected !== undefined && corrected !== l.unitCostCents ? (
                        <span>
                          {money(corrected)}
                          <span className="block text-xs text-slate-500">came in at {money(l.unitCostCents)}</span>
                        </span>
                      ) : (
                        <span className={l.unitCostCents === 0 && l.type === "ADJUSTMENT_IN" ? "font-medium text-rose-600" : ""}>{money(l.unitCostCents)}</span>
                      )}
                    </Td>
                  ) : null}
                  <Td className="text-xs">
                    {l.identifiers.length === 0
                      ? "—"
                      : l.identifiers.map((u, index) => (
                          <span key={u.stockUnitId}>
                            {index > 0 ? ", " : ""}
                            <Link href={`/inventory/units/${u.stockUnitId}`} className="font-mono text-indigo-600 hover:underline">
                              {u.identifier}
                            </Link>
                          </span>
                        ))}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      {corrections.length > 0 ? (
        <Card>
          <CardHeader title="Cost corrections" />
          <ul className="divide-y divide-slate-100 text-sm">
            {corrections.map((c) => (
              <li key={c.id} className="px-5 py-2.5">
                <div>
                  {c.label}: {money(c.fromCents)} → <strong>{money(c.toCents)}</strong>
                  <span className="text-slate-500">
                    {" "}
                    · {formatDateTime(c.at)} · {c.by}
                    {c.correctionNo ? ` · ${c.correctionNo}` : ""}
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  {[
                    c.unitsChanged > 0 ? `${c.unitsChanged} phone${c.unitsChanged === 1 ? "" : "s"}` : null,
                    c.salesChanged > 0 ? `profit corrected on ${c.saleNumbers.join(", ")}` : null,
                    c.transfersChanged > 0 ? `${c.transfersChanged} transfer line${c.transfersChanged === 1 ? "" : "s"}` : null,
                    c.unitsSkipped > 0 ? `${c.unitsSkipped} left alone (cost changed separately)` : null,
                    c.averageFromCents !== null && c.averageToCents !== null && c.averageFromCents !== c.averageToCents
                      ? `${c.quantityInStock} in stock, average ${money(c.averageFromCents)} → ${money(c.averageToCents)}`
                      : null,
                    c.reason,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
