"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { InvoiceCostLine, InvoiceCostsResult, PurchaseOrderDetail } from "@/modules/purchasing/client";

type Receipt = PurchaseOrderDetail["receipts"][number];

/**
 * "Enter invoice costs" on a goods receipt: the supplier's invoice came (or the cost was typed wrong). Check first —
 * it shows what changes (phones in stock, sold ones' profit, transfers, accessories' average) — then save.
 */
export function InvoiceCostsButton({ receipt, currency }: { receipt: Receipt; currency: string }) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [open, setOpen] = useState(false);
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [invoiceNo, setInvoiceNo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ key: string; result: InvoiceCostsResult } | null>(null);
  const [saved, setSaved] = useState<InvoiceCostsResult | null>(null);

  const missing = receipt.lines.some((l) => l.unitCostCents === 0);

  function start() {
    setCosts(Object.fromEntries(receipt.lines.map((l) => [l.id, l.unitCostCents])));
    setInvoiceNo(receipt.supplierInvoiceNo ?? "");
    setNote("");
    setError(null);
    setChecked(null);
    setSaved(null);
    setOpen(true);
  }

  const payload = {
    lines: receipt.lines.map((l) => ({ goodsReceiptItemId: l.id, unitCostCents: costs[l.id] ?? l.unitCostCents })),
    supplierInvoiceNo: invoiceNo.trim() || null,
    note: note.trim() || null,
  };
  const key = JSON.stringify(payload);
  const upToDate = checked?.key === key;
  const changed = receipt.lines.filter((l) => (costs[l.id] ?? l.unitCostCents) !== l.unitCostCents);

  async function run(check: boolean) {
    setError(null);
    setBusy(true);
    try {
      const result = await apiRequest<InvoiceCostsResult>(`/api/goods-receipts/${receipt.id}/invoice-costs`, { body: { ...payload, check } });
      if (check) setChecked({ key, result });
      else {
        setSaved(result);
        router.refresh();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const shown = saved ?? (upToDate && checked ? checked.result : null);

  return (
    <>
      <Button variant={missing ? "primary" : "secondary"} size="sm" onClick={start}>
        Enter invoice costs
      </Button>
      <Modal
        open={open}
        title={`Enter invoice costs · ${receipt.number}`}
        onClose={() => setOpen(false)}
        size="xl"
        footer={
          saved ? (
            <Button onClick={() => setOpen(false)}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => run(true)} loading={busy && !upToDate}>
                Check
              </Button>
              <Button onClick={() => run(false)} loading={busy && upToDate} disabled={!upToDate}>
                Save costs
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          {saved ? (
            <Alert tone="green">
              Saved{saved.adjustmentNumber ? ` — adjustment ${saved.adjustmentNumber}` : ""}. The new costs are on the goods receipt, the
              phones and the sales listed below.
            </Alert>
          ) : (
            <p className="text-sm text-slate-600">
              Type the cost on the supplier&apos;s invoice. Everything that still has the old cost gets the new one: phones in stock (also
              reserved, in repair, in transit), the profit of phones already sold, and transfer lines. Accessories: the part still in stock
              is re-valued (average cost); sold ones keep their cost.
            </p>
          )}

          {!saved ? (
            <>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Cost now</th>
                      <th className="px-3 py-2 text-right">Invoice cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receipt.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{l.label}</div>
                          <div className="text-xs text-slate-500">
                            {l.sku} {l.serialized ? <Badge tone="indigo">IMEI</Badge> : null}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.quantity}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${l.unitCostCents === 0 ? "font-medium text-rose-600" : ""}`}>
                          {money(l.unitCostCents)}
                        </td>
                        <td className="px-3 py-2">
                          <MoneyInput
                            className="ml-auto w-32"
                            value={costs[l.id] ?? l.unitCostCents}
                            onChange={(c) => setCosts((all) => ({ ...all, [l.id]: c }))}
                            ariaLabel={`Invoice cost of ${l.label}`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Supplier's invoice no.">
                  <input className={inputClass} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={60} />
                </Field>
                <Field label="Note (optional)">
                  <input
                    className={inputClass}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={200}
                    placeholder="e.g. cost typed wrong on receiving"
                  />
                </Field>
              </div>
              {changed.length === 0 && !upToDate ? <p className="text-xs text-slate-500">Change a cost (or the invoice no.), then Check.</p> : null}
            </>
          ) : null}

          {shown ? <InvoiceCostsSummary result={shown} money={money} /> : null}
          {!saved && checked && !upToDate ? <p className="text-xs text-amber-700">Something changed — Check again before saving.</p> : null}
        </div>
      </Modal>
    </>
  );
}

function InvoiceCostsSummary({ result, money }: { result: InvoiceCostsResult; money: (c: number) => string }) {
  const changes = result.lines.filter((l) => l.fromCents !== l.toCents);
  if (changes.length === 0) {
    return (
      <p className="text-sm text-slate-600">
        No cost changes{result.supplierInvoiceNo ? ` — only the invoice no. ${result.saved ? "was saved" : "will be saved"}` : ""}.
      </p>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="font-medium text-slate-900">{result.saved ? "What changed" : "What will change"}</div>
      <ul className="space-y-2">
        {changes.map((l) => (
          <li key={l.goodsReceiptItemId}>
            <div>
              <span className="font-medium">{l.description}</span>: {money(l.fromCents)} → <strong>{money(l.toCents)}</strong>
            </div>
            <LineEffects line={l} money={money} />
          </li>
        ))}
      </ul>
      {result.intercompanyInvoices.length > 0 ? (
        <Alert tone="amber">
          Inter-company invoices issued with the old cost: {result.intercompanyInvoices.map((i) => `${i.number} (${i.transferNumber})`).join(", ")} —
          void them and issue them again on the transfer.
        </Alert>
      ) : null}
    </div>
  );
}

function LineEffects({ line, money }: { line: InvoiceCostLine; money: (c: number) => string }) {
  const items: string[] = [];
  if (line.serialized) {
    items.push(`${line.unitsToChange} of ${line.units} phone${line.units === 1 ? "" : "s"} get the new cost`);
    if (line.salesToChange > 0) items.push(`profit corrected on ${line.salesToChange} sale line${line.salesToChange === 1 ? "" : "s"} (${line.saleNumbers.join(", ")})`);
    if (line.transfersToChange > 0) items.push(`${line.transfersToChange} transfer line${line.transfersToChange === 1 ? "" : "s"}`);
  } else if (line.inStock !== null) {
    items.push(
      line.inStock > 0
        ? `${line.inStock} of ${line.quantity} still in stock (estimate) — average cost ${money(line.averageFromCents ?? 0)} → ${money(line.averageToCents ?? 0)}; sold ones keep their cost`
        : `none of them is in stock any more — the average cost stays; sold ones keep their cost`,
    );
  }
  return (
    <div className="text-xs text-slate-600">
      {items.join(" · ")}
      {line.unitsSkipped.length > 0 ? (
        <div className="text-amber-700">
          Left alone (cost changed separately): {line.unitsSkipped.map((u) => `${u.identifier} (${money(u.costCents)})`).join(", ")}
        </div>
      ) : null}
    </div>
  );
}
