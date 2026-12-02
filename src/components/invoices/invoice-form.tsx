"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CompanyCustomerDialog } from "@/components/invoices/company-customer-dialog";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card, CardHeader, EmptyState } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { identifierKey, parseIdentifierInput } from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";
import { priceLines, type CompanyCustomer } from "@/modules/sales/client";

type OutletInfo = { id: string; code: string; name: string; gstRegistered: boolean; taxRateBps: number };
type Unit = { stockUnitId: string; identifier: string; costCents: number };
/** Phones: one row per model with one price; accessories: quantity */
type Row =
  | { kind: "units"; key: string; variantId: string; label: string; sku: string; units: Unit[]; unitPriceCents: number; needsPrice: boolean }
  | {
      kind: "quantity";
      key: string;
      variantId: string;
      label: string;
      sku: string;
      quantity: number;
      costCents: number;
      unitPriceCents: number;
      /** No fixed price (product setting): it cannot go out at 0 */
      needsPrice: boolean;
    };

export function InvoiceForm({
  outlets,
  defaultOutletId,
  customers: initialCustomers,
  methods,
  salespeople,
  currentUserId,
  currency,
  showCost,
}: {
  outlets: OutletInfo[];
  defaultOutletId: string;
  customers: CompanyCustomer[];
  methods: { id: string; name: string; isCash: boolean }[];
  /** Staff of each outlet ("Sold by") */
  salespeople: Record<string, { id: string; name: string }[]>;
  currentUserId: string;
  currency: string;
  showCost: boolean;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [customers, setCustomers] = useState(initialCustomers);
  const [outletId, setOutletId] = useState(outlets.some((o) => o.id === defaultOutletId) ? defaultOutletId : (outlets[0]?.id ?? ""));
  const [customerId, setCustomerId] = useState("");
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [pricesIncludeTax, setPricesIncludeTax] = useState(false);
  const [zeroRated, setZeroRated] = useState(false);
  const [termDays, setTermDays] = useState<number | null>(null);
  const [customerRef, setCustomerRef] = useState("");
  const [deliverTo, setDeliverTo] = useState("");
  const [notes, setNotes] = useState("");
  const [soldBy, setSoldBy] = useState(currentUserId);
  const [rows, setRows] = useState<Row[]>([]);
  const [scan, setScan] = useState("");
  const [scanMessages, setScanMessages] = useState<string[]>([]);
  const [looking, setLooking] = useState(false);
  const [paidNow, setPaidNow] = useState(0);
  const [payMethodId, setPayMethodId] = useState(methods.find((m) => !m.isCash)?.id ?? methods[0]?.id ?? "");
  const [payRef, setPayRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const outlet = outlets.find((o) => o.id === outletId);
  const customer = customers.find((c) => c.id === customerId) ?? null;
  const rate = outlet?.gstRegistered && !zeroRated ? outlet.taxRateBps : 0;
  const staff = salespeople[outletId] ?? [];

  const pricing = useMemo(() => {
    const lines = rows.flatMap((r) =>
      r.kind === "units"
        ? r.units.map(() => ({ quantity: 1, unitPriceCents: r.unitPriceCents, discountCents: 0 }))
        : [{ quantity: r.quantity, unitPriceCents: r.unitPriceCents, discountCents: 0 }],
    );
    try {
      return lines.length ? priceLines(lines, rate, pricesIncludeTax) : null;
    } catch {
      return null;
    }
  }, [rows, rate, pricesIncludeTax]);
  const total = pricing?.totalCents ?? 0;
  const onAccount = Math.max(0, total - paidNow);
  const pieces = rows.reduce((s, r) => s + (r.kind === "units" ? r.units.length : r.quantity), 0);
  const cost = rows.reduce((s, r) => s + (r.kind === "units" ? r.units.reduce((a, u) => a + u.costCents, 0) : r.quantity * r.costCents), 0);
  const overLimit =
    customer && customer.creditLimitCents !== null && onAccount > 0 && customer.owedCents + onAccount > customer.creditLimitCents
      ? customer.owedCents + onAccount - customer.creditLimitCents
      : 0;

  async function addScanned(text: string) {
    const parsed = parseIdentifierInput(text);
    const ids = parsed.identifiers.map(identifierKey);
    if (ids.length === 0) {
      setScanMessages(parsed.errors);
      return;
    }
    setLooking(true);
    try {
      const result = await apiRequest<{
        found: {
          stockUnitId: string;
          identifier: string;
          variantId: string;
          label: string;
          sku: string;
          priceCents: number;
          costCents: number;
          priceAtSale: boolean;
        }[];
        problems: string[];
      }>("/api/invoices/lookup", { body: { identifiers: ids, outletId } });
      const messages = [...parsed.errors, ...result.problems];
      setRows((list) => {
        const next = list.map((r) => (r.kind === "units" ? { ...r, units: [...r.units] } : r));
        const taken = new Set(next.flatMap((r) => (r.kind === "units" ? r.units.map((u) => u.stockUnitId) : [])));
        for (const f of result.found) {
          if (taken.has(f.stockUnitId)) {
            messages.push(`${f.identifier} is already on the invoice`);
            continue;
          }
          taken.add(f.stockUnitId);
          const row = next.find((r) => r.kind === "units" && r.variantId === f.variantId);
          const unit = { stockUnitId: f.stockUnitId, identifier: f.identifier, costCents: f.costCents };
          if (row && row.kind === "units") row.units.push(unit);
          else
            next.push({
              kind: "units",
              key: `u-${f.variantId}`,
              variantId: f.variantId,
              label: f.label,
              sku: f.sku,
              units: [unit],
              unitPriceCents: 0,
              needsPrice: f.priceAtSale,
            });
        }
        return next;
      });
      setScanMessages(messages);
      setScan(parsed.invalidTokens.join("\n"));
    } catch (err) {
      setScanMessages([errorMessage(err)]);
    } finally {
      setLooking(false);
    }
  }

  function addVariant(v: VariantSearchResult) {
    setRows((list) => {
      const existing = list.find((r) => r.kind === "quantity" && r.variantId === v.variantId);
      if (existing && existing.kind === "quantity") return list.map((r) => (r === existing ? { ...existing, quantity: existing.quantity + 1 } : r));
      return [
        ...list,
        {
          kind: "quantity",
          key: `q-${v.variantId}`,
          variantId: v.variantId,
          label: v.label,
          sku: v.sku,
          quantity: 1,
          costCents: v.costCents,
          unitPriceCents: 0,
          needsPrice: v.priceAtSale,
        },
      ];
    });
  }

  const update = (key: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? ({ ...r, ...patch } as Row) : r)));

  async function save() {
    setError(null);
    if (!customer) return setError("Choose the company");
    if (rows.length === 0) return setError("Add what you are selling");
    if (rows.some((r) => r.needsPrice && r.unitPriceCents === 0)) return setError("Type the price of every item marked “Enter price” (no fixed price)");
    if (rows.some((r) => r.unitPriceCents === 0) && !window.confirm("Some items have no price (free of charge). Issue the invoice anyway?")) return;
    if (paidNow > total) return setError("More is paid than the invoice total");
    if (overLimit > 0 && !window.confirm(`${customer.name} will be ${money(overLimit)} over their credit limit. Issue the invoice anyway?`)) return;
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string; number: string }>("/api/invoices", {
        body: {
          outletId,
          customerId: customer.id,
          pricesIncludeTax,
          zeroRated: rate === 0 && zeroRated,
          termDays: termDays ?? customer.creditTermDays,
          customerRef: customerRef || null,
          deliverTo: deliverTo || null,
          notes: notes || null,
          lines: rows.flatMap((r) =>
            r.kind === "units"
              ? r.units.map((u) => ({ variantId: r.variantId, stockUnitId: u.stockUnitId, quantity: 1, unitPriceCents: r.unitPriceCents, salespersonId: soldBy }))
              : [{ variantId: r.variantId, quantity: r.quantity, unitPriceCents: r.unitPriceCents, salespersonId: soldBy }],
          ),
          payments: paidNow > 0 ? [{ paymentMethodId: payMethodId, amountCents: paidNow, reference: payRef || null }] : [],
        },
      });
      router.push(`/sales/${result.id}?invoice=new`);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert>{error}</Alert> : null}
      <Card>
        <CardHeader title="Bill to" />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-3">
          <Field label="Company">
            <div className="flex gap-2">
              <select
                className={selectClass}
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  setTermDays(null);
                }}
              >
                <option value="">— choose —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <Button variant="secondary" onClick={() => setAddingCustomer(true)}>
                New
              </Button>
            </div>
          </Field>
          {customer ? (
            <div className="text-sm text-slate-600 md:col-span-2">
              <div>
                {[customer.uen ? `UEN ${customer.uen}` : null, customer.gstRegNo ? `GST ${customer.gstRegNo}` : null, customer.country].filter(Boolean).join(" · ") ||
                  "No UEN / GST no. — add them for a tax invoice"}
              </div>
              {customer.address ? <div className="whitespace-pre-line text-xs text-slate-500">{customer.address}</div> : null}
              <div className="mt-1 text-xs">
                Owes {money(customer.owedCents)}
                {customer.overdueCents > 0 ? <span className="text-rose-700"> ({money(customer.overdueCents)} overdue)</span> : null}
                {customer.creditLimitCents !== null ? ` · limit ${money(customer.creditLimitCents)}` : ""} · terms {customer.creditTermDays} days
              </div>
            </div>
          ) : null}
          <Field label="Their PO / reference" hint="Optional">
            <input className={inputClass} value={customerRef} maxLength={60} onChange={(e) => setCustomerRef(e.target.value)} />
          </Field>
          <Field label="Deliver to" hint="If not the billing address" className="md:col-span-2">
            <input className={inputClass} value={deliverTo} maxLength={400} onChange={(e) => setDeliverTo(e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Invoice" />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <Field label="Issued from" hint="Stock comes from here; its company is on the invoice">
            <select
              className={selectClass}
              value={outletId}
              onChange={(e) => {
                if (rows.some((r) => r.kind === "units") && !window.confirm("The scanned IMEIs are for the other outlet — clear them?")) return;
                setOutletId(e.target.value);
                setRows((list) => list.filter((r) => r.kind === "quantity"));
                setSoldBy(currentUserId);
              }}
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
          </Field>
          {outlet?.gstRegistered ? (
            <Field label="Prices typed">
              <select className={selectClass} value={pricesIncludeTax ? "incl" : "excl"} onChange={(e) => setPricesIncludeTax(e.target.value === "incl")}>
                <option value="excl">Before GST (GST added)</option>
                <option value="incl">Including GST</option>
              </select>
            </Field>
          ) : (
            <div className="text-xs text-slate-500 md:pt-6">{outlet?.code}&apos;s company is not GST-registered: no GST on this invoice.</div>
          )}
          {outlet?.gstRegistered ? (
            <label className="flex items-center gap-2 text-sm md:pt-6">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 accent-indigo-600" checked={zeroRated} onChange={(e) => setZeroRated(e.target.checked)} />
              Export — GST 0% (zero-rated)
            </label>
          ) : null}
          <Field label="Days to pay" hint={customer ? `Their terms: ${customer.creditTermDays} days` : undefined}>
            <input
              type="number"
              min={0}
              max={365}
              className={`${inputClass} w-24`}
              value={termDays ?? customer?.creditTermDays ?? 0}
              onChange={(e) => setTermDays(Math.min(365, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
            />
          </Field>
          {staff.length > 1 ? (
            <Field label="Sold by">
              <select className={selectClass} value={soldBy} onChange={(e) => setSoldBy(e.target.value)}>
                {staff.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="Items" description="Scan or paste the IMEIs (one price per model), and search accessories. Type the price for this customer." />
        <div className="grid gap-4 border-b border-slate-100 px-5 py-3 md:grid-cols-2">
          <div>
            <span className="mb-1 block text-xs font-medium text-slate-700">IMEI / serial (paste many at once)</span>
            <div className="flex items-start gap-2">
              <textarea
                className={`${inputClass} font-mono`}
                rows={3}
                value={scan}
                spellCheck={false}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value.length - scan.length > 1) void addScanned(value);
                  else setScan(value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addScanned(scan);
                  }
                }}
              />
              <Button variant="secondary" onClick={() => void addScanned(scan)} loading={looking}>
                Add
              </Button>
            </div>
            {scanMessages.length > 0 ? (
              <ul className="mt-1 space-y-0.5 text-xs text-rose-600">
                {scanMessages.slice(0, 8).map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
                {scanMessages.length > 8 ? <li>… and {scanMessages.length - 8} more</li> : null}
              </ul>
            ) : null}
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-slate-700">Accessory / other product (quantity)</span>
            <VariantPicker currency={currency} types={["NON_SERIALIZED"]} outletId={outletId} onSelect={addVariant} showCost={showCost} />
          </div>
        </div>
        {rows.length === 0 ? (
          <EmptyState title="Nothing added yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2">Item</th>
                  <th className="px-4 py-2 text-right">Qty</th>
                  <th className="px-4 py-2 text-right">Unit price {pricesIncludeTax || rate === 0 ? "" : "(before GST)"}</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const qty = r.kind === "units" ? r.units.length : r.quantity;
                  const rowCost = r.kind === "units" ? r.units.reduce((a, u) => a + u.costCents, 0) : r.quantity * r.costCents;
                  return (
                    <tr key={r.key} className="align-top">
                      <td className="px-4 py-2">
                        <div className="font-medium text-slate-900">{r.label}</div>
                        <div className="text-xs text-slate-500">
                          {r.sku}
                          {showCost ? ` · cost ${money(rowCost)}` : ""}
                        </div>
                        {r.kind === "units" ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {r.units.map((u) => (
                              <span key={u.stockUnitId} className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 font-mono text-[11px] text-slate-600">
                                {u.identifier}
                                <button
                                  type="button"
                                  className="text-slate-400 hover:text-rose-600"
                                  aria-label={`Remove ${u.identifier}`}
                                  onClick={() =>
                                    setRows((list) =>
                                      list
                                        .map((x) => (x.key === r.key && x.kind === "units" ? { ...x, units: x.units.filter((y) => y.stockUnitId !== u.stockUnitId) } : x))
                                        .filter((x) => x.kind === "quantity" || x.units.length > 0),
                                    )
                                  }
                                >
                                  ✕
                                </button>
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {r.kind === "units" ? (
                          <span className="tabular-nums">{qty}</span>
                        ) : (
                          <input
                            type="number"
                            min={1}
                            className={`${inputClass} ml-auto w-20 text-right`}
                            value={r.quantity}
                            onChange={(e) => update(r.key, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                          />
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <MoneyInput
                          className="ml-auto w-32"
                          value={r.unitPriceCents}
                          onChange={(c) => update(r.key, { unitPriceCents: c })}
                          ariaLabel={`Price of ${r.label}`}
                          blankZero={r.needsPrice}
                          placeholder={r.needsPrice ? "Enter price" : undefined}
                          invalid={r.needsPrice && r.unitPriceCents === 0}
                        />
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(qty * r.unitPriceCents)}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label="Remove"
                          onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                        >
                          <Icon name="trash" className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-col items-end gap-1 border-t border-slate-100 px-5 py-3 text-sm">
          <div className="flex w-72 justify-between text-slate-600">
            <span>{pieces} pcs · subtotal</span>
            <span className="tabular-nums">{money(pricing ? pricing.totalCents - (pricesIncludeTax ? 0 : pricing.taxCents) : 0)}</span>
          </div>
          {rate > 0 ? (
            <div className="flex w-72 justify-between text-slate-600">
              <span>GST {rate / 100}%{pricesIncludeTax ? " (included)" : ""}</span>
              <span className="tabular-nums">{money(pricing?.taxCents ?? 0)}</span>
            </div>
          ) : zeroRated ? (
            <div className="flex w-72 justify-between text-slate-600">
              <span>GST 0% (zero-rated export)</span>
              <span className="tabular-nums">{money(0)}</span>
            </div>
          ) : null}
          <div className="flex w-72 justify-between text-base font-semibold text-slate-900">
            <span>Total</span>
            <span className="tabular-nums">{money(total)}</span>
          </div>
          {showCost && total > 0 ? (
            <div className="flex w-72 justify-between text-xs text-slate-500">
              <span>Cost · profit before GST</span>
              <span className="tabular-nums">
                {money(cost)} · {money(total - (pricing?.taxCents ?? 0) - cost)}
              </span>
            </div>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader title="Payment" description="Leave it at 0 if they pay later — the whole invoice goes on their account." />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <Field label="Paid now">
            <MoneyInput value={paidNow} onChange={setPaidNow} ariaLabel="Paid now" />
          </Field>
          {paidNow > 0 ? (
            <>
              <Field label="Paid by">
                <select className={selectClass} value={payMethodId} onChange={(e) => setPayMethodId(e.target.value)}>
                  {methods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reference" hint="Bank / PayNow ref., cheque no.">
                <input className={inputClass} value={payRef} maxLength={80} onChange={(e) => setPayRef(e.target.value)} />
              </Field>
            </>
          ) : null}
          <div className="text-sm md:pt-6">
            On account: <strong className="tabular-nums">{money(onAccount)}</strong>
          </div>
        </div>
        {overLimit > 0 ? (
          <div className="px-5 pb-4">
            <Alert tone="amber">
              {customer?.name} already owes {money(customer?.owedCents ?? 0)} — with this invoice they will be {money(overLimit)} over their credit limit.
            </Alert>
          </div>
        ) : null}
        <div className="px-5 pb-4">
          <Field label="Note on the invoice" hint="Optional">
            <input className={inputClass} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Card>

      <div className="flex items-center justify-end gap-3">
        <Link href="/invoices" className="text-sm text-slate-600 hover:underline">
          Cancel
        </Link>
        <Button onClick={save} loading={busy} disabled={busy || looking || rows.length === 0 || !customer}>
          Issue invoice {total > 0 ? money(total) : ""}
        </Button>
      </div>

      {addingCustomer ? (
        <CompanyCustomerDialog
          open
          customer={null}
          onClose={() => setAddingCustomer(false)}
          onSaved={async (id) => {
            setAddingCustomer(false);
            router.refresh();
            // show the new company straight away (the page data refreshes in the background)
            const fresh = await apiRequest<CompanyCustomer[]>("/api/company-customers/list").catch(() => null);
            if (fresh) setCustomers(fresh);
            setCustomerId(id);
          }}
        />
      ) : null}
    </div>
  );
}
