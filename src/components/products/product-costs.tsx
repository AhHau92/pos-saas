import Link from "next/link";
import type { ReactNode } from "react";
import { AverageCostButton } from "@/components/costs/average-cost-button";
import { Card, CardHeader, EmptyState, Table, Td, Th } from "@/components/ui/primitives";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";
import type { StockInHistoryRow } from "@/modules/costs";
import { ADJUSTMENT_REASON_LABELS, type AdjustmentReasonValue, type AverageCostChange, type VariantStockSummary } from "@/modules/inventory";
import type { ProductTypeValue } from "@/modules/products";
import type { PurchaseHistoryRow } from "@/modules/purchasing";

const HISTORY_ROWS = 100;

type HistoryRow = {
  key: string;
  at: string;
  variantId: string;
  from: string;
  document: ReactNode;
  outletCode: string;
  quantity: number;
  costCents: number;
  /** The cost it came in with, when it was corrected later */
  cameInCents: number | null;
};

/**
 * Product page, for people who see costs: stock and cost of each SKU (accessories: the average cost, changed only with
 * a reason), the purchase history (each delivery's own price — the average hides it) and the average cost changes.
 */
export function ProductCosts({
  currency,
  productType,
  variants,
  stock,
  purchases,
  stockIns,
  averageChanges,
  canChangeAverage,
  links,
}: {
  currency: string;
  productType: ProductTypeValue;
  variants: { id: string; sku: string; label: string; isActive: boolean; costCents: number }[];
  stock: VariantStockSummary[];
  purchases: PurchaseHistoryRow[];
  stockIns: StockInHistoryRow[];
  averageChanges: AverageCostChange[];
  /** inventory.adjust (+ reports.view, already needed to see this) */
  canChangeAverage: boolean;
  /** Which documents the user can open */
  links: { purchaseOrders: boolean; adjustments: boolean };
}) {
  const money = (c: number) => formatMoney(c, currency);
  const accessory = productType === "NON_SERIALIZED";
  const byId = new Map(variants.map((v) => [v.id, v]));
  const stockOf = new Map(stock.map((s) => [s.variantId, s]));
  // purchases come newest first: the first one of a variant is its latest purchase
  const latest = new Map<string, PurchaseHistoryRow>();
  for (const p of purchases) if (!latest.has(p.variantId)) latest.set(p.variantId, p);

  const history: HistoryRow[] = [
    ...purchases.map((p) => ({
      key: `grn-${p.id}`,
      at: p.at,
      variantId: p.variantId,
      from: p.supplierName,
      document: (
        <>
          {links.purchaseOrders ? (
            <Link href={`/purchasing/orders/${p.purchaseOrderId}#${p.goodsReceiptNumber}`} className="text-indigo-600 hover:underline">
              {p.goodsReceiptNumber}
            </Link>
          ) : (
            p.goodsReceiptNumber
          )}
          {p.supplierInvoiceNo ? <span className="block text-xs text-slate-500">invoice {p.supplierInvoiceNo}</span> : null}
        </>
      ),
      outletCode: p.outletCode,
      quantity: p.quantity,
      costCents: p.unitCostCents,
      cameInCents: p.receivedCostCents,
    })),
    ...stockIns.map((s) => ({
      key: `adj-${s.key}`,
      at: s.at,
      variantId: s.variantId,
      from: ADJUSTMENT_REASON_LABELS[s.reason as AdjustmentReasonValue] ?? s.reason,
      document: links.adjustments ? (
        <Link href={`/inventory/adjustments/${s.adjustmentId}`} className="text-indigo-600 hover:underline">
          {s.adjustmentNo}
        </Link>
      ) : (
        s.adjustmentNo
      ),
      outletCode: s.outletCode,
      quantity: s.quantity,
      costCents: s.costCents,
      cameInCents: s.lineCostCents !== s.costCents ? s.lineCostCents : null,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, HISTORY_ROWS);
  const more = purchases.length >= HISTORY_ROWS || stockIns.length >= HISTORY_ROWS;

  const shown = variants.filter((v) => v.isActive || (stockOf.get(v.id)?.onHand ?? 0) !== 0);
  const item = (variantId: string) => {
    const v = byId.get(variantId);
    return v ? (
      <>
        <div className="font-medium">{v.label}</div>
        <div className="font-mono text-xs text-slate-500">{v.sku}</div>
      </>
    ) : (
      "—"
    );
  };

  return (
    <div className="mt-6 space-y-6">
      <Card>
        <CardHeader
          title="Stock & costs"
          description={
            accessory
              ? "Cost = the average cost of the stock (all outlets): what each one in stock is worth and the cost of what is sold. Each purchase's own price is in the purchase history."
              : "Each IMEI has its own cost (IMEI page → Change cost). The cost here is only the usual cost, used to fill in new purchase orders."
          }
        />
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">In stock</Th>
              <Th className="text-right">{accessory ? "Average cost" : "Usual cost"}</Th>
              <Th>Latest purchase</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((v) => {
              const s = stockOf.get(v.id);
              const last = latest.get(v.id);
              return (
                <tr key={v.id}>
                  <Td>{item(v.id)}</Td>
                  <Td className="text-right tabular-nums">{s?.onHand ?? 0}</Td>
                  <Td className="text-right tabular-nums">{money(v.costCents)}</Td>
                  <Td className="text-sm">
                    {last ? (
                      <>
                        <span className="tabular-nums">{money(last.unitCostCents)}</span>
                        <span className="text-slate-500">
                          {" "}
                          · {formatDate(last.at)} · {last.supplierName}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </Td>
                  <Td className="text-right">
                    {accessory && canChangeAverage && s?.hasHistory ? (
                      <AverageCostButton variantId={v.id} label={v.label} currency={currency} costCents={v.costCents} />
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>

      <Card>
        <CardHeader
          title="Purchase history"
          description="When it came in and what each one cost — goods received from suppliers and stock-in adjustments (opening stock, found, stock count), newest first. Trade-ins are on the Trade-ins page."
        />
        {history.length === 0 ? (
          <EmptyState title="Nothing has come in yet" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Item</Th>
                  <Th>From</Th>
                  <Th>Document</Th>
                  <Th>Outlet</Th>
                  <Th className="text-right">Qty</Th>
                  <Th className="text-right">Cost each</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.key}>
                    <Td className="whitespace-nowrap text-sm">{formatDate(h.at)}</Td>
                    <Td>{item(h.variantId)}</Td>
                    <Td className="text-sm">{h.from}</Td>
                    <Td className="text-sm">{h.document}</Td>
                    <Td className="text-sm">{h.outletCode}</Td>
                    <Td className="text-right tabular-nums">{h.quantity}</Td>
                    <Td className="text-right tabular-nums">
                      <span className={h.costCents === 0 ? "font-medium text-rose-600" : ""}>{money(h.costCents)}</span>
                      {h.cameInCents !== null ? <span className="block text-xs text-slate-500">came in at {money(h.cameInCents)}</span> : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {more ? <p className="px-5 py-2 text-xs text-slate-500">Showing the latest {HISTORY_ROWS}.</p> : null}
          </>
        )}
      </Card>

      {accessory && averageChanges.length > 0 ? (
        <Card>
          <CardHeader
            title="Average cost changes"
            description="Changed by hand (with the reason), by invoice costs entered later, or by an adjustment's costs corrected"
          />
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Item</Th>
                <Th>Change</Th>
                <Th>Document</Th>
                <Th>By</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {averageChanges.map((c) => (
                <tr key={c.id}>
                  <Td className="whitespace-nowrap text-sm">{formatDateTime(c.at)}</Td>
                  <Td>{item(c.variantId)}</Td>
                  <Td className="text-sm">{c.note ?? `Average → ${money(c.costCents)}`}</Td>
                  <Td className="text-sm">
                    {links.adjustments ? (
                      <Link href={`/inventory/adjustments/${c.refId}`} className="text-indigo-600 hover:underline">
                        {c.refNo}
                      </Link>
                    ) : (
                      c.refNo
                    )}
                    <span className="block text-xs text-slate-500">{c.outletCode}</span>
                  </Td>
                  <Td className="text-sm">{c.user ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
