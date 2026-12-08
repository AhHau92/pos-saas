"use client";

import { CostLinesDialog } from "@/components/costs/cost-lines-dialog";
import type { StockInLine } from "@/modules/costs/client";

/** "Correct costs" on a stock-in adjustment (opening stock typed wrong, a found phone, stocktake extras …). */
export function AdjustmentCostsButton({
  adjustmentId,
  adjustmentNo,
  lines,
  currency,
}: {
  adjustmentId: string;
  adjustmentNo: string;
  lines: StockInLine[];
  currency: string;
}) {
  return (
    <CostLinesDialog
      buttonLabel="Correct costs"
      buttonVariant={lines.some((l) => l.costCents === 0) ? "primary" : "secondary"}
      title={`Correct costs · ${adjustmentNo}`}
      intro={
        <>
          Type the right cost for the lines that were typed wrong. Everything that still has the wrong cost gets the right one: the phones (also
          the ones already sold — their profit is corrected — and the ones moved to another outlet). Accessories: the part still in stock is
          re-valued (average cost); sold ones keep their cost.
        </>
      }
      currency={currency}
      costLabel="Right cost"
      lines={lines.map((l) => ({ key: l.key, label: l.label, sku: l.sku, serialized: l.serialized, quantity: l.quantity, costCents: l.costCents }))}
      fields={[{ name: "reason", label: "Why", required: true, placeholder: "e.g. cost column wrong in the opening stock file", maxLength: 200 }]}
      endpoint={`/api/inventory/adjustments/${adjustmentId}/costs`}
      buildBody={(costs, values) => ({
        lines: lines.map((l) => ({ key: l.key, unitCostCents: costs[l.key] ?? l.costCents })),
        reason: (values.reason ?? "").trim(),
      })}
    />
  );
}
