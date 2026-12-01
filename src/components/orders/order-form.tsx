"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFields, type CustomerValue } from "@/components/customers/customer-fields";
import { OrderItemsEditor, orderLinesPayload, orderLinesTotal, type OrderItemMode, type OrderLineDraft } from "@/components/orders/order-items-editor";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

/** New order: one or more items (reserved from stock, or pre-ordered) with the customer's deposit. */
export function OrderForm({
  currency,
  paymentMethods,
  defaultHoldUntil,
  initialMode = "reserve",
}: {
  currency: string;
  paymentMethods: { id: string; name: string }[];
  /** e.g. 7 days from today ("YYYY-MM-DD"); "" = no date */
  defaultHoldUntil: string;
  /** New pre-order: the item search starts in pre-order mode */
  initialMode?: OrderItemMode;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [customer, setCustomer] = useState<CustomerValue>({ id: null, name: "", phone: "" });
  const [lines, setLines] = useState<OrderLineDraft[]>([]);
  const [depositCents, setDepositCents] = useState(0);
  const [paymentMethodId, setPaymentMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [holdUntil, setHoldUntil] = useState(defaultHoldUntil);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const totalCents = orderLinesTotal(lines);

  async function save() {
    setError(null);
    if (!customer.phone.trim() || !customer.name.trim()) return setError("Enter the customer's phone number and name");
    if (lines.length === 0) return setError("Add the items the deposit is for");
    if (depositCents <= 0) return setError("Enter the deposit amount");
    if (depositCents > totalCents) return setError("The deposit is more than the total");
    if (!paymentMethodId) return setError("Choose how the deposit is paid");
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string }>("/api/orders", {
        body: {
          customer: customer.id ? { id: customer.id } : { name: customer.name.trim(), phone: customer.phone.trim() },
          items: orderLinesPayload(lines),
          holdUntil: holdUntil || null,
          notes: notes.trim() || null,
          deposit: { paymentMethodId, amountCents: depositCents, reference: reference.trim() || null },
        },
      });
      router.push(`/orders/${result.id}?created=1`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}

      <Card>
        <CardHeader title="Customer" description="Needed to contact them when the order is ready" />
        <div className="px-5 py-4">
          <CustomerFields value={customer} onChange={setCustomer} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Items" description="Reserve what is in stock and pre-order what is not — both can be on the same order." />
        <div className="px-5 py-4">
          <OrderItemsEditor currency={currency} lines={lines} onChange={setLines} initialMode={initialMode} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Deposit" description="The deposit is a part payment: it is taken off the total when the customer collects" />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Deposit" hint={totalCents > 0 ? `Total ${money(totalCents)} · balance on collection ${money(Math.max(0, totalCents - depositCents))}` : undefined}>
            <MoneyInput value={depositCents} onChange={setDepositCents} ariaLabel="Deposit" />
          </Field>
          <Field label="Paid by">
            <select className={selectClass} value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)}>
              {paymentMethods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reference (optional)" hint="Card approval code, PayNow reference …">
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
          </Field>
          <Field label="Keep until (optional)" hint="Shown as overdue after this date — can be changed later">
            <input type="date" className={inputClass} value={holdUntil} onChange={(e) => setHoldUntil(e.target.value)} />
          </Field>
          <Field label="Notes (optional)" className="sm:col-span-2">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="e.g. will collect after payday" />
          </Field>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} loading={busy}>
          <Icon name="check" className="h-4 w-4" /> Save order · deposit {money(depositCents)}
        </Button>
      </div>
    </div>
  );
}
