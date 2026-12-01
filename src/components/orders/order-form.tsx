"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFields, type CustomerValue } from "@/components/customers/customer-fields";
import { OrderItemPicker, type OrderItemMode, type PickedOrderItem } from "@/components/orders/order-item-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

/** New order: reserve a phone in stock, or pre-order a product — with the customer's deposit. */
export function OrderForm({
  currency,
  outletId,
  paymentMethods,
  defaultHoldUntil,
}: {
  currency: string;
  outletId: string;
  paymentMethods: { id: string; name: string }[];
  /** e.g. 7 days from today ("YYYY-MM-DD") */
  defaultHoldUntil: string;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [customer, setCustomer] = useState<CustomerValue>({ id: null, name: "", phone: "" });
  const [mode, setMode] = useState<OrderItemMode>("reserve");
  const [item, setItem] = useState<PickedOrderItem | null>(null);
  const [priceCents, setPriceCents] = useState(0);
  const [depositCents, setDepositCents] = useState(0);
  const [paymentMethodId, setPaymentMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [holdUntil, setHoldUntil] = useState(defaultHoldUntil);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    if (!customer.phone.trim() || !customer.name.trim()) return setError("Enter the customer's phone number and name");
    if (!item) return setError(mode === "reserve" ? "Scan a phone that is in stock at this outlet" : "Choose the product to pre-order");
    if (depositCents <= 0) return setError("Enter the deposit amount");
    if (depositCents > priceCents) return setError("The deposit is more than the price");
    if (!paymentMethodId) return setError("Choose how the deposit is paid");
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string }>("/api/orders", {
        body: {
          customer: customer.id ? { id: customer.id } : { name: customer.name.trim(), phone: customer.phone.trim() },
          identifier: item.kind === "unit" ? item.identifier : null,
          variantId: item.kind === "variant" ? item.variantId : null,
          priceCents,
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
        <CardHeader title="What the deposit is for" />
        <div className="px-5 py-4">
          <OrderItemPicker
            currency={currency}
            outletId={outletId}
            mode={mode}
            onModeChange={(next) => {
              setMode(next);
              setPriceCents(0);
              setHoldUntil(next === "preorder" ? "" : defaultHoldUntil);
            }}
            onPick={(picked) => {
              setItem(picked);
              if (picked) setPriceCents(picked.priceCents);
            }}
          />
        </div>
      </Card>

      <Card>
        <CardHeader title="Price and deposit" description="The deposit is a part payment: it is taken off the price when the customer collects" />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Agreed price">
            <MoneyInput value={priceCents} onChange={setPriceCents} ariaLabel="Agreed price" />
          </Field>
          <Field label="Deposit" hint={priceCents > 0 && depositCents > 0 ? `Balance on collection: ${money(Math.max(0, priceCents - depositCents))}` : undefined}>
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
          <Field label="Notes (optional)">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="e.g. wants a case and screen protector" />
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
