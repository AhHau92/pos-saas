"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/time";
import { allocateCustomerPayment } from "@/modules/sales/client";

type OpenInvoice = { id: string; number: string; balanceCents: number; dueDate: string | null; createdAt: string };

/** Record money received from the company; it pays the oldest invoices first unless you choose. */
export function ReceivePaymentButton({
  customerId,
  invoices,
  methods,
  currency,
  today,
}: {
  customerId: string;
  invoices: OpenInvoice[];
  methods: { id: string; name: string; isCash: boolean }[];
  currency: string;
  today: string;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const owed = invoices.reduce((s, i) => s + i.balanceCents, 0);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(owed);
  const [methodId, setMethodId] = useState(methods.find((m) => /bank|paynow/i.test(m.name))?.id ?? methods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today);
  const [choose, setChoose] = useState(false);
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isCash = methods.find((m) => m.id === methodId)?.isCash ?? false;
  const requested = choose ? Object.entries(chosen).filter(([, c]) => c > 0).map(([saleId, amountCents]) => ({ saleId, amountCents })) : [];
  const plan = allocateCustomerPayment(amount, invoices, requested);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/customer-payments", {
        body: {
          customerId,
          amountCents: amount,
          paymentMethodId: methodId,
          reference: reference || null,
          date: isCash ? null : date,
          allocations: choose ? requested : undefined,
        },
      });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={owed === 0}>
        Receive payment
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="lg"
        title="Payment received"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy} disabled={amount <= 0 || amount > owed || plan.leftCents > 0}>
              Save {money(amount)}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount" hint={`They owe ${money(owed)}`}>
              <MoneyInput value={amount} onChange={setAmount} ariaLabel="Amount received" />
            </Field>
            <Field label="Paid by">
              <select className={selectClass} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.isCash ? `${m.name} (into the drawer)` : m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reference" hint="Bank / PayNow ref., cheque no.">
              <input className={inputClass} value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
            </Field>
            {!isCash ? (
              <Field label="Date received">
                <input type="date" className={inputClass} value={date} max={today} onChange={(e) => setDate(e.target.value)} />
              </Field>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300 accent-indigo-600" checked={choose} onChange={(e) => setChoose(e.target.checked)} />
            Choose which invoices it pays (otherwise the oldest first)
          </label>
          <div className="overflow-hidden rounded-md border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Invoice</th>
                  <th className="px-3 py-1.5 text-right font-medium">Owes</th>
                  <th className="px-3 py-1.5 text-right font-medium">This payment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-1.5">
                      {i.number}
                      {i.dueDate ? <span className="text-xs text-slate-500"> · due {formatDate(i.dueDate)}</span> : null}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(i.balanceCents)}</td>
                    <td className="px-3 py-1.5 text-right">
                      {choose ? (
                        <MoneyInput
                          className="ml-auto w-28"
                          value={chosen[i.id] ?? 0}
                          onChange={(c) => setChosen((x) => ({ ...x, [i.id]: Math.min(c, i.balanceCents) }))}
                          ariaLabel={`Amount for ${i.number}`}
                        />
                      ) : (
                        <span className="tabular-nums">{money(plan.allocations.find((a) => a.saleId === i.id)?.amountCents ?? 0)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.leftCents > 0 ? <Alert tone="amber">{money(plan.leftCents)} is not placed on an invoice yet.</Alert> : null}
        </div>
      </Modal>
    </>
  );
}
