"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { unitStatusText, type UnitStatus } from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";
import type { CustomerDTO } from "@/modules/sales/client";

type FoundUnit = {
  id: string;
  imei: string | null;
  serialNumber: string | null;
  status: UnitStatus;
  statusNote: string | null;
  outletId: string;
  outletCode: string;
  label: string;
  sku: string;
  priceCents: number;
};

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
  const [mode, setMode] = useState<"reserve" | "preorder">("reserve");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [matches, setMatches] = useState<CustomerDTO[]>([]);
  const [identifier, setIdentifier] = useState("");
  const [unit, setUnit] = useState<FoundUnit | null>(null);
  const [variant, setVariant] = useState<VariantSearchResult | null>(null);
  const [priceCents, setPriceCents] = useState(0);
  const [depositCents, setDepositCents] = useState(0);
  const [paymentMethodId, setPaymentMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [holdUntil, setHoldUntil] = useState(defaultHoldUntil);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // existing customers by phone / name
  useEffect(() => {
    const q = phone.replace(/\D/g, "").length >= 4 ? phone : name.trim().length >= 3 ? name : "";
    if (!q || customerId) {
      setMatches([]);
      return;
    }
    const t = setTimeout(() => {
      apiRequest<CustomerDTO[]>(`/api/customers?q=${encodeURIComponent(q)}`)
        .then((rows) => setMatches(rows.slice(0, 5)))
        .catch(() => setMatches([]));
    }, 250);
    return () => clearTimeout(t);
  }, [phone, name, customerId]);

  async function findUnit() {
    setError(null);
    setUnit(null);
    if (!identifier.trim()) return;
    try {
      const found = await apiRequest<FoundUnit>(`/api/inventory/units/lookup?identifier=${encodeURIComponent(identifier.trim())}`);
      setUnit(found);
      setPriceCents(found.priceCents);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const unitProblem =
    unit && unit.status !== "IN_STOCK"
      ? `This phone is ${unitStatusText(unit.status, unit.statusNote).toLowerCase()} — it cannot be reserved`
      : unit && unit.outletId !== outletId
        ? `This phone is at ${unit.outletCode} — reserve it there, or transfer it first`
        : null;

  async function save() {
    setError(null);
    if (!phone.trim() || !name.trim()) return setError("Enter the customer's phone number and name");
    if (mode === "reserve" && (!unit || unitProblem)) return setError(unitProblem ?? "Scan the phone to reserve");
    if (mode === "preorder" && !variant) return setError("Choose the product to pre-order");
    if (depositCents <= 0) return setError("Enter the deposit amount");
    if (depositCents > priceCents) return setError("The deposit is more than the price");
    if (!paymentMethodId) return setError("Choose how the deposit is paid");
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string }>("/api/orders", {
        body: {
          customer: customerId ? { id: customerId } : { name: name.trim(), phone: phone.trim() },
          identifier: mode === "reserve" ? (unit?.imei ?? unit?.serialNumber ?? identifier.trim()) : null,
          variantId: mode === "preorder" ? variant?.variantId : null,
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
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Phone">
            <input
              className={inputClass}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setCustomerId(null);
              }}
              placeholder="9123 4567"
            />
          </Field>
          <Field label="Name">
            <input
              className={inputClass}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setCustomerId(null);
              }}
            />
          </Field>
          {customerId ? (
            <div className="sm:col-span-2">
              <Badge tone="green">Existing customer</Badge>
            </div>
          ) : matches.length > 0 ? (
            <div className="sm:col-span-2">
              <div className="mb-1 text-xs text-slate-500">Existing customers — click to use:</div>
              <div className="flex flex-wrap gap-2">
                {matches.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="rounded-full border border-slate-200 px-3 py-1 text-sm hover:bg-slate-50"
                    onClick={() => {
                      setCustomerId(c.id);
                      setName(c.name);
                      setPhone(c.phone ?? "");
                      setMatches([]);
                    }}
                  >
                    {c.name} {c.phone ? <span className="text-slate-500">· {c.phone}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="What the deposit is for" />
        <div className="space-y-4 px-5 py-4">
          <div className="flex gap-2 text-sm">
            {(
              [
                ["reserve", "Reserve a phone in stock"],
                ["preorder", "Pre-order (not in stock yet)"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setMode(value);
                  setUnit(null);
                  setVariant(null);
                  setPriceCents(0);
                  if (value === "preorder") setHoldUntil("");
                  else setHoldUntil(defaultHoldUntil);
                }}
                className={`rounded-full border px-3 py-1 ${mode === value ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === "reserve" ? (
            <>
              <Field label="Scan the phone (IMEI / serial)">
                <div className="flex gap-2">
                  <input
                    className={`${inputClass} font-mono`}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void findUnit();
                      }
                    }}
                    placeholder="Scan IMEI…"
                  />
                  <Button variant="secondary" onClick={() => findUnit()}>
                    Find
                  </Button>
                </div>
              </Field>
              {unit ? (
                <div className={`rounded-md border px-3 py-2 text-sm ${unitProblem ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-slate-50"}`}>
                  <div className="font-medium">{unit.label}</div>
                  <div className="text-slate-600">
                    {unit.imei ?? unit.serialNumber} · {unit.outletCode} · {unitStatusText(unit.status, unit.statusNote)} · {money(unit.priceCents)}
                  </div>
                  {unitProblem ? <div className="mt-1 text-rose-700">{unitProblem}</div> : null}
                </div>
              ) : null}
            </>
          ) : (
            <>
              <Field label="Product">
                <VariantPicker
                  currency={currency}
                  outletId={outletId}
                  types={["SERIALIZED", "NON_SERIALIZED"]}
                  onSelect={(v) => {
                    setVariant(v);
                    setPriceCents(v.priceCents);
                  }}
                />
              </Field>
              {variant ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <div className="font-medium">{variant.label}</div>
                  <div className="text-slate-600">
                    {variant.sku} · {money(variant.priceCents)} — assign the phone when it arrives
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Price and deposit" description="The deposit is a part payment: it is taken off the price when the customer collects" />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Agreed price (incl. GST)">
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
          <Field label="Keep until (optional)" hint="Shown as overdue after this date">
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
