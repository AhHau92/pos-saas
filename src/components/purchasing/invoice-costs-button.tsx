"use client";

import { CostLinesDialog } from "@/components/costs/cost-lines-dialog";
import type { PurchaseOrderDetail } from "@/modules/purchasing/client";

type Receipt = PurchaseOrderDetail["receipts"][number];

/** "Enter invoice costs" on a goods receipt: the supplier's invoice came (or the cost was typed wrong). */
export function InvoiceCostsButton({ receipt, currency }: { receipt: Receipt; currency: string }) {
  return (
    <CostLinesDialog
      buttonLabel="Enter invoice costs"
      buttonVariant={receipt.lines.some((l) => l.unitCostCents === 0) ? "primary" : "secondary"}
      title={`Enter invoice costs · ${receipt.number}`}
      intro={
        <>
          Type the cost on the supplier&apos;s invoice. Everything that still has the old cost gets the new one: phones in stock (also reserved, in
          repair, in transit), the profit of phones already sold, and transfer lines. Accessories: the part still in stock is re-valued
          (average cost); sold ones keep their cost.
        </>
      }
      currency={currency}
      costLabel="Invoice cost"
      lines={receipt.lines.map((l) => ({ key: l.id, label: l.label, sku: l.sku, serialized: l.serialized, quantity: l.quantity, costCents: l.unitCostCents }))}
      fields={[
        { name: "supplierInvoiceNo", label: "Supplier's invoice no.", initial: receipt.supplierInvoiceNo ?? "", maxLength: 60 },
        { name: "note", label: "Note", placeholder: "e.g. cost typed wrong on receiving", maxLength: 200 },
      ]}
      endpoint={`/api/goods-receipts/${receipt.id}/invoice-costs`}
      buildBody={(costs, values) => ({
        lines: receipt.lines.map((l) => ({ goodsReceiptItemId: l.id, unitCostCents: costs[l.id] ?? l.unitCostCents })),
        supplierInvoiceNo: (values.supplierInvoiceNo ?? "").trim() || null,
        note: (values.note ?? "").trim() || null,
      })}
    />
  );
}
