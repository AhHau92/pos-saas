"use client";

import { useState } from "react";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { unitStatusText, type UnitStatus } from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";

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

export type OrderItemMode = "reserve" | "preorder";

/** What the order is for: a phone in stock (reserved) or a model to pre-order. */
export type PickedOrderItem =
  | { kind: "unit"; identifier: string; label: string; priceCents: number }
  | { kind: "variant"; variantId: string; label: string; priceCents: number };

/**
 * Choose the item of a customer order: scan a phone in stock at this outlet, or pick a model to pre-order.
 * Calls `onPick` with a valid item, or null (nothing chosen / the scanned phone cannot be reserved).
 */
export function OrderItemPicker({
  currency,
  outletId,
  mode,
  onModeChange,
  onPick,
  currentUnitId = null,
}: {
  currency: string;
  /** The order's outlet: the phone must be in stock there */
  outletId: string;
  mode: OrderItemMode;
  onModeChange: (mode: OrderItemMode) => void;
  onPick: (item: PickedOrderItem | null) => void;
  /** Changing an order: the phone it has reserved now */
  currentUnitId?: string | null;
}) {
  const money = (c: number) => formatMoney(c, currency);
  const [identifier, setIdentifier] = useState("");
  const [unit, setUnit] = useState<FoundUnit | null>(null);
  const [variant, setVariant] = useState<VariantSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function problemOf(found: FoundUnit): string | null {
    if (currentUnitId && found.id === currentUnitId) return "This is already the phone reserved for this order";
    if (found.status !== "IN_STOCK") return `This phone is ${unitStatusText(found.status, found.statusNote).toLowerCase()} — it cannot be reserved`;
    if (found.outletId !== outletId) return `This phone is at ${found.outletCode} — reserve it there, or transfer it first`;
    return null;
  }

  async function findUnit() {
    setError(null);
    setUnit(null);
    onPick(null);
    const text = identifier.trim();
    if (!text) return;
    try {
      const found = await apiRequest<FoundUnit>(`/api/inventory/units/lookup?identifier=${encodeURIComponent(text)}`);
      setUnit(found);
      onPick(problemOf(found) ? null : { kind: "unit", identifier: found.imei ?? found.serialNumber ?? text, label: found.label, priceCents: found.priceCents });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const unitProblem = unit ? problemOf(unit) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm">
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
              if (value === mode) return;
              setIdentifier("");
              setUnit(null);
              setVariant(null);
              setError(null);
              onPick(null);
              onModeChange(value);
            }}
            className={`rounded-full border px-3 py-1 ${mode === value ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {error ? <Alert>{error}</Alert> : null}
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
                onPick({ kind: "variant", variantId: v.variantId, label: v.label, priceCents: v.priceCents });
              }}
            />
          </Field>
          {variant ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <div className="font-medium">{variant.label}</div>
              <div className="text-slate-600">
                {variant.sku} · {money(variant.priceCents)}
                {variant.productType === "SERIALIZED" ? " — assign the phone when it arrives" : ""}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
