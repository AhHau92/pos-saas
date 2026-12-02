"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { checkboxClass, Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge, Card, CardHeader, EmptyState } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { identifierKey, parseIdentifierInput, UNIT_STATUS_LABELS, type UnitStatus } from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";
import {
  SUPPLIER_RETURN_REASON_LABELS,
  SUPPLIER_RETURN_REASONS,
  type ReturnUnitLookup,
  type SupplierReturnReasonValue,
} from "@/modules/purchasing/client";

type UnitLine = {
  kind: "unit";
  key: string;
  identifier: string;
  label: string;
  sku: string;
  status: string;
  costCents: number;
  creditCents: number;
  boughtFrom: string | null;
  problem: string | null;
  note: string;
};

type QuantityLine = {
  kind: "quantity";
  key: string;
  variantId: string;
  label: string;
  sku: string;
  quantity: number;
  costCents: number;
  creditCents: number;
  fromStock: boolean;
  note: string;
};

type Line = UnitLine | QuantityLine;

export function SupplierReturnForm({
  suppliers,
  outlets,
  defaultOutletId,
  currency,
}: {
  suppliers: { id: string; name: string }[];
  outlets: { id: string; code: string; name: string }[];
  defaultOutletId: string;
  currency: string;
}) {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [outletId, setOutletId] = useState(outlets.some((o) => o.id === defaultOutletId) ? defaultOutletId : (outlets[0]?.id ?? ""));
  const [reason, setReason] = useState<SupplierReturnReasonValue>("DEFECTIVE");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [scan, setScan] = useState("");
  const [scanMessages, setScanMessages] = useState<string[]>([]);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Latest lines for the async lookups (kept in step after each render) */
  const linesRef = useRef(lines);
  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  const money = (c: number) => formatMoney(c, currency);
  const pieces = lines.reduce((s, l) => s + (l.kind === "unit" ? 1 : l.quantity), 0);
  const totalCost = lines.reduce((s, l) => s + (l.kind === "unit" ? l.costCents : l.quantity * l.costCents), 0);
  const totalCredit = lines.reduce((s, l) => s + (l.kind === "unit" ? l.creditCents : l.quantity * l.creditCents), 0);
  const blocked = lines.some((l) => l.kind === "unit" && l.problem);

  async function lookup(identifier: string): Promise<ReturnUnitLookup> {
    const params = new URLSearchParams({ q: identifier, supplierId, outletId });
    return apiRequest<ReturnUnitLookup>(`/api/supplier-returns/lookup?${params.toString()}`);
  }

  // a different supplier / outlet: check the scanned units again
  useEffect(() => {
    const units = linesRef.current.filter((l): l is UnitLine => l.kind === "unit");
    if (units.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = new Map<string, string | null>();
      for (const u of units) {
        try {
          results.set(u.key, (await lookup(u.identifier)).problem);
        } catch (err) {
          results.set(u.key, errorMessage(err));
        }
      }
      if (!cancelled) {
        setLines((list) => list.map((l) => (l.kind === "unit" && results.has(l.key) ? { ...l, problem: results.get(l.key) ?? null } : l)));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId, outletId]);

  async function addScanned(text: string) {
    if (!text.trim()) return;
    const parsed = parseIdentifierInput(text);
    const messages = [...parsed.errors];
    setLooking(true);
    const known = new Set(linesRef.current.filter((l) => l.kind === "unit").map((l) => l.key));
    const added: UnitLine[] = [];
    for (const id of parsed.identifiers) {
      const value = identifierKey(id);
      try {
        const unit = await lookup(value);
        if (known.has(unit.id)) {
          messages.push(`${unit.identifier} is already in the list`);
          continue;
        }
        if (unit.problem) {
          messages.push(`${unit.identifier}: ${unit.problem} — cannot be sent back from here`);
          continue;
        }
        known.add(unit.id);
        added.push({
          kind: "unit",
          key: unit.id,
          identifier: unit.identifier,
          label: unit.label,
          sku: unit.sku,
          status: unit.status,
          costCents: unit.costCents,
          creditCents: unit.costCents,
          boughtFrom: unit.boughtFrom,
          problem: null,
          note: "",
        });
      } catch (err) {
        messages.push(errorMessage(err));
      }
    }
    setLooking(false);
    if (added.length > 0) setLines((list) => [...list, ...added]);
    setScanMessages(messages);
    setScan(parsed.invalidTokens.join("\n"));
  }

  function addVariant(v: VariantSearchResult) {
    setLines((list) => {
      const existing = list.find((l): l is QuantityLine => l.kind === "quantity" && l.variantId === v.variantId);
      if (existing) return list.map((l) => (l === existing ? { ...existing, quantity: existing.quantity + 1 } : l));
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
          creditCents: v.costCents,
          fromStock: true,
          note: "",
        },
      ];
    });
  }

  function update(key: string, patch: Partial<UnitLine> | Partial<QuantityLine>) {
    setLines((list) => list.map((l) => (l.key === key ? ({ ...l, ...patch } as Line) : l)));
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiRequest<{ id: string }>("/api/supplier-returns", {
        body: {
          supplierId,
          outletId,
          reason,
          reference: reference || null,
          notes: notes || null,
          items: lines.map((l) =>
            l.kind === "unit"
              ? { identifier: l.identifier, creditCents: l.creditCents, note: l.note || null }
              : { variantId: l.variantId, quantity: l.quantity, creditCents: l.creditCents, fromStock: l.fromStock, note: l.note || null },
          ),
        },
      });
      router.push(`/purchasing/returns/${result.id}`);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (suppliers.length === 0) {
    return (
      <Alert tone="amber">
        Add a supplier first:{" "}
        <Link href="/purchasing/suppliers" className="underline">
          Suppliers
        </Link>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {error ? <Alert>{error}</Alert> : null}
      <Card>
        <div className="grid gap-4 px-5 py-4 md:grid-cols-3">
          <Field label="Supplier">
            <select className={selectClass} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sent from outlet" hint="The goods leave this outlet's stock now">
            <select className={selectClass} value={outletId} onChange={(e) => setOutletId(e.target.value)}>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason">
            <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value as SupplierReturnReasonValue)}>
              {SUPPLIER_RETURN_REASONS.map((r) => (
                <option key={r} value={r}>
                  {SUPPLIER_RETURN_REASON_LABELS[r]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Supplier's RMA / reference" hint="Optional">
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />
          </Field>
          <Field label="Notes" className="md:col-span-2">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Fault, courier, who collected…" />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="What goes back"
          description="Scan the IMEI of each phone. For accessories and parts, search the product and enter the quantity."
        />
        <div className="grid gap-4 border-b border-slate-100 px-5 py-3 md:grid-cols-2">
          <div>
            <span className="mb-1 block text-xs font-medium text-slate-700">IMEI / serial</span>
            <div className="flex items-start gap-2">
              <textarea
                className={`${inputClass} font-mono`}
                rows={2}
                value={scan}
                spellCheck={false}
                placeholder={"Scan here, or paste a list"}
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
                {scanMessages.slice(0, 6).map((m, index) => (
                  <li key={index}>{m}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-slate-700">Accessory / part (quantity)</span>
            <VariantPicker currency={currency} types={["NON_SERIALIZED"]} outletId={outletId} onSelect={addVariant} showCost />
          </div>
        </div>
        {lines.length === 0 ? (
          <EmptyState title="Nothing added yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2">Item</th>
                  <th className="px-4 py-2 text-right">Qty</th>
                  <th className="px-4 py-2 text-right">Cost</th>
                  <th className="px-4 py-2 text-right">Credit expected / pc</th>
                  <th className="px-4 py-2">Fault / note</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l) => (
                  <tr key={l.key} className={l.kind === "unit" && l.problem ? "bg-rose-50" : undefined}>
                    <td className="px-4 py-2">
                      <div className="font-medium text-slate-900">{l.label}</div>
                      <div className="text-xs text-slate-500">
                        {l.sku}
                        {l.kind === "unit" ? (
                          <>
                            {" · "}
                            <span className="font-mono">{l.identifier}</span>{" "}
                            {l.status !== "IN_STOCK" ? <Badge tone="amber">{UNIT_STATUS_LABELS[l.status as UnitStatus] ?? l.status}</Badge> : null}
                          </>
                        ) : null}
                      </div>
                      {l.kind === "unit" && l.boughtFrom ? <div className="text-xs text-slate-400">Bought from {l.boughtFrom}</div> : null}
                      {l.kind === "unit" && l.problem ? <div className="text-xs font-medium text-rose-600">{l.problem}</div> : null}
                      {l.kind === "quantity" ? (
                        <label className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
                          <input
                            type="checkbox"
                            className={checkboxClass}
                            checked={!l.fromStock}
                            onChange={(e) => update(l.key, { fromStock: !e.target.checked })}
                          />
                          Not in stock (faulty piece already taken out, e.g. from a customer refund)
                        </label>
                      ) : null}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {l.kind === "unit" ? (
                        <span className="tabular-nums">1</span>
                      ) : (
                        <input
                          type="number"
                          min={1}
                          className={`${inputClass} ml-auto w-20 text-right`}
                          value={l.quantity}
                          onChange={(e) => update(l.key, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                        />
                      )}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-600">{money(l.costCents)}</td>
                    <td className="px-4 py-2 text-right">
                      <MoneyInput className="ml-auto w-28" value={l.creditCents} onChange={(c) => update(l.key, { creditCents: c })} ariaLabel="Credit expected per piece" />
                    </td>
                    <td className="px-4 py-2">
                      <input className={`${inputClass} w-48`} value={l.note} maxLength={200} onChange={(e) => update(l.key, { note: e.target.value })} />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setLines((list) => list.filter((x) => x.key !== l.key))}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Remove"
                      >
                        <Icon name="trash" className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="text-sm">
                  <td className="px-4 py-3 text-right font-semibold">Total</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{pieces}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-600">{money(totalCost)}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(totalCredit)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      <div className="flex items-center justify-end gap-3">
        <span className="text-xs text-slate-500">The goods leave stock now. Record the supplier&apos;s answer (credit, replacement or rejected) later.</span>
        <Button onClick={save} loading={busy} disabled={busy || lines.length === 0 || blocked || looking}>
          Send back to supplier
        </Button>
      </div>
    </div>
  );
}
