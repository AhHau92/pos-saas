"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { AvailableUnit } from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";
import type { PosLookupResult } from "@/modules/sales/client";

/** reserve = an item in stock here, set aside now; preorder = not in stock yet, ordered for the customer */
export type OrderItemMode = "reserve" | "preorder";

/** One line of an order while it is being made / changed. */
export type OrderLineDraft = {
  key: string;
  /** An item already on the order (Change order); null = new */
  existingId: string | null;
  /** New line: the phone in stock to reserve (IMEI / serial) */
  identifier: string | null;
  variantId: string;
  description: string;
  sku: string;
  /** IMEI / serial product: one line per phone */
  serialized: boolean;
  quantity: number;
  unitPriceCents: number;
  /** New quantity product: set aside from this outlet's stock now (false = pre-order) */
  reserve: boolean;
  /** Quantity products: for sale here when added (null = unknown) */
  onHand: number | null;
  /** Existing item: how it stands, e.g. "Reserved 3599…", "Set aside", "Pre-order" */
  state?: string;
};

let seq = 0;
const newKey = () => `l${Date.now()}-${++seq}`;

export function orderLinesTotal(lines: OrderLineDraft[]): number {
  return lines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
}

const MODES: { value: OrderItemMode; label: string; hint: string; placeholder: string }[] = [
  {
    value: "reserve",
    label: "Reserve from stock",
    hint: "Scan the phone or search the product. It is set aside now — nobody else can buy it.",
    placeholder: "Scan IMEI / serial, or search product name / SKU…",
  },
  {
    value: "preorder",
    label: "Pre-order (not in stock yet)",
    hint: "Search the model. When it arrives, scan its IMEI (or set it aside) on the order.",
    placeholder: "Search the model to pre-order — name / SKU…",
  },
];

/**
 * Order items: reserve what is in stock (scan an IMEI / serial, or search a product by name / SKU), or pre-order
 * what is not in yet. Phones, tablets, watches and accessories — with or without IMEI.
 */
export function OrderItemsEditor({
  currency,
  lines,
  onChange,
  initialMode = "reserve",
}: {
  currency: string;
  lines: OrderLineDraft[];
  onChange: (lines: OrderLineDraft[]) => void;
  initialMode?: OrderItemMode;
}) {
  const money = (c: number) => formatMoney(c, currency);
  const [mode, setMode] = useState<OrderItemMode>(initialMode);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<PosLookupResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [picker, setPicker] = useState<{ variant: VariantSearchResult; units: AvailableUnit[] | null } | null>(null);
  const [notice, setNotice] = useState<{ tone: "red" | "amber"; text: string } | null>(null);
  const latest = useRef("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const modeInfo = MODES.find((m) => m.value === mode)!;

  // live search while typing (IMEI → that phone; otherwise name / SKU / barcode)
  useEffect(() => {
    latest.current = query;
    const text = query.trim();
    if (text.length < 2) {
      setResult(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const found = await apiRequest<PosLookupResult>(`/api/orders/lookup?q=${encodeURIComponent(text)}`);
        if (latest.current.trim() === text) setResult(found);
      } catch (err) {
        if (latest.current.trim() === text) setNotice({ tone: "red", text: errorMessage(err) });
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const taken = new Set(lines.filter((l) => l.identifier).map((l) => l.identifier!));

  function clearSearch() {
    setQuery("");
    setResult(null);
    setPicker(null);
    window.setTimeout(() => searchRef.current?.focus(), 0);
  }

  function add(line: Omit<OrderLineDraft, "key" | "existingId">, message: string | null = null) {
    setNotice(message ? { tone: "amber", text: message } : null);
    // the same quantity product again (same way): one more on its line
    if (!line.serialized) {
      const same = lines.find((l) => !l.existingId && !l.serialized && l.variantId === line.variantId && l.reserve === line.reserve);
      if (same) {
        onChange(lines.map((l) => (l.key === same.key ? { ...l, quantity: Math.min(99, l.quantity + line.quantity) } : l)));
        clearSearch();
        return;
      }
    }
    onChange([...lines, { ...line, key: newKey(), existingId: null }]);
    clearSearch();
  }

  function addUnit(unit: { identifier: string; variantId: string; label: string; sku: string; priceCents: number }) {
    if (taken.has(unit.identifier)) {
      setNotice({ tone: "red", text: `${unit.identifier} is already on the order` });
      return;
    }
    add({ identifier: unit.identifier, variantId: unit.variantId, description: unit.label, sku: unit.sku, serialized: true, quantity: 1, unitPriceCents: unit.priceCents, reserve: false, onHand: null });
  }

  function addPreorder(v: VariantSearchResult) {
    add({
      identifier: null,
      variantId: v.variantId,
      description: v.label,
      sku: v.sku,
      serialized: v.productType === "SERIALIZED",
      quantity: 1,
      unitPriceCents: v.priceCents,
      reserve: false,
      onHand: v.onHand,
    });
  }

  async function chooseVariant(v: VariantSearchResult) {
    setNotice(null);
    if (mode === "preorder") {
      addPreorder(v);
      return;
    }
    if (v.productType === "NON_SERIALIZED") {
      const inStock = (v.onHand ?? 0) >= 1;
      add(
        { identifier: null, variantId: v.variantId, description: v.label, sku: v.sku, serialized: false, quantity: 1, unitPriceCents: v.priceCents, reserve: inStock, onHand: v.onHand },
        inStock ? null : `${v.label}: none for sale here — added as a pre-order`,
      );
      return;
    }
    // a phone: choose the one in stock to reserve
    setPicker({ variant: v, units: null });
    try {
      const units = await apiRequest<AvailableUnit[]>(`/api/inventory/units/available?variantId=${encodeURIComponent(v.variantId)}`);
      setPicker({ variant: v, units });
    } catch (err) {
      setPicker({ variant: v, units: [] });
      setNotice({ tone: "red", text: errorMessage(err) });
    }
  }

  function update(key: string, patch: Partial<OrderLineDraft>) {
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  const unitResult = result?.kind === "unit" ? result.unit : null;
  const unitId = unitResult ? (unitResult.imei ?? unitResult.serialNumber ?? "") : "";
  const variants = result?.kind === "variants" ? result.variants.filter((v) => v.productType !== "SERVICE") : [];
  const pickable = picker?.units?.filter((u) => !taken.has(u.imei ?? u.serialNumber ?? "")) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-sm">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => {
              setMode(m.value);
              setPicker(null);
              setNotice(null);
              window.setTimeout(() => searchRef.current?.focus(), 0);
            }}
            className={`rounded-full border px-3 py-1 ${mode === m.value ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-500">{modeInfo.hint}</p>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">
          <Icon name="search" className="h-4 w-4" />
        </span>
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPicker(null);
            setNotice(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            // scanner: Enter on a phone that can be reserved adds it at once
            if (unitResult && unitResult.available) addUnit({ identifier: unitId, variantId: unitResult.variantId, label: unitResult.label, sku: unitResult.sku, priceCents: unitResult.priceCents });
          }}
          placeholder={modeInfo.placeholder}
          className={`${inputClass} pl-9`}
        />
        {searching ? <span className="absolute inset-y-0 right-3 flex items-center text-xs text-slate-400">Searching…</span> : null}
      </div>
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      {/* search results */}
      {unitResult ? (
        <div className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm ${unitResult.available ? "border-slate-200 bg-slate-50" : "border-rose-200 bg-rose-50"}`}>
          <div>
            <div className="font-medium">{unitResult.label}</div>
            <div className="text-slate-600">
              <span className="font-mono">{unitId}</span> · {money(unitResult.priceCents)}
            </div>
            {unitResult.message ? <div className="mt-0.5 text-rose-700">{unitResult.message}</div> : null}
          </div>
          {unitResult.available ? (
            <Button size="sm" onClick={() => addUnit({ identifier: unitId, variantId: unitResult.variantId, label: unitResult.label, sku: unitResult.sku, priceCents: unitResult.priceCents })}>
              Reserve this one
            </Button>
          ) : null}
        </div>
      ) : null}
      {result?.kind === "none" ? <p className="text-sm text-slate-500">{result.message}</p> : null}
      {variants.length > 0 && !picker ? (
        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
          {variants.map((v) => (
            <li key={v.variantId}>
              <button type="button" onClick={() => chooseVariant(v)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-indigo-50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900">{v.label}</span>
                  <span className="text-xs text-slate-500">
                    {v.sku}
                    {v.productType === "SERIALIZED" ? " · IMEI / serial" : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-semibold tabular-nums">{money(v.priceCents)}</span>
                  {mode === "preorder" ? (
                    <span className="text-xs text-indigo-600">Pre-order</span>
                  ) : v.onHand !== null ? (
                    <span className={`text-xs ${v.onHand > 0 ? "text-emerald-600" : "text-slate-500"}`}>{v.onHand} here</span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picker ? (
        <div className="rounded-md border border-indigo-100 p-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-medium">{picker.variant.label}</span>
            <button type="button" className="text-xs text-slate-500 underline" onClick={() => setPicker(null)}>
              Back
            </button>
          </div>
          {picker.units === null ? (
            <p className="text-slate-500">Loading phones in stock…</p>
          ) : (
            <>
              {pickable.length > 0 ? (
                <>
                  <div className="mb-1 text-xs text-slate-500">In stock here — choose the one to reserve:</div>
                  <ul className="mb-3 max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                    {pickable.map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <span>
                          <span className="font-mono">{u.imei ?? u.serialNumber}</span>
                          {u.grade ? <span className="ml-2 text-xs text-slate-500">Grade {u.grade}</span> : null}
                          {u.batteryHealth ? <span className="ml-2 text-xs text-slate-500">Battery {u.batteryHealth}%</span> : null}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            addUnit({ identifier: u.imei ?? u.serialNumber ?? "", variantId: picker.variant.variantId, label: picker.variant.label, sku: picker.variant.sku, priceCents: u.priceCents })
                          }
                        >
                          Reserve · {money(u.priceCents)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="mb-2 text-slate-600">None in stock here.</p>
              )}
              <Button size="sm" variant={pickable.length > 0 ? "secondary" : "primary"} onClick={() => addPreorder(picker.variant)}>
                Pre-order this model instead
              </Button>
            </>
          )}
        </div>
      ) : null}

      {/* the order's lines */}
      {lines.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-500">
          No items yet. Phones, tablets, watches, accessories — with or without IMEI.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
          {lines.map((l) => (
            <li key={l.key} className="grid grid-cols-12 items-center gap-3 px-3 py-2.5">
              <div className="col-span-12 min-w-0 sm:col-span-6">
                <div className="truncate text-sm font-medium text-slate-900">{l.description}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span>{l.sku}</span>
                  {l.existingId ? (
                    <Badge tone={l.state === "Pre-order" ? "amber" : "purple"}>{l.state}</Badge>
                  ) : l.serialized ? (
                    l.identifier ? (
                      <Badge tone="purple">Reserve {l.identifier}</Badge>
                    ) : (
                      <Badge tone="amber">Pre-order — scan IMEI when it arrives</Badge>
                    )
                  ) : (
                    <select
                      className={`${selectClass} w-auto py-0.5 text-xs`}
                      value={l.reserve ? "reserve" : "preorder"}
                      onChange={(e) => update(l.key, { reserve: e.target.value === "reserve" })}
                      aria-label="Reserve or pre-order"
                    >
                      <option value="reserve">Set aside from stock{l.onHand !== null ? ` (${l.onHand} here)` : ""}</option>
                      <option value="preorder">Pre-order</option>
                    </select>
                  )}
                </div>
                {!l.existingId && !l.serialized && l.reserve && l.onHand !== null && l.onHand < l.quantity ? (
                  <div className="mt-0.5 text-xs text-rose-600">Only {l.onHand} for sale here — choose Pre-order for the rest</div>
                ) : null}
              </div>
              <div className="col-span-3 sm:col-span-2">
                {l.serialized ? (
                  <div className="text-center text-sm text-slate-500">1</div>
                ) : (
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={l.quantity}
                    onChange={(e) => update(l.key, { quantity: Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1))) })}
                    className={`${inputClass} text-center`}
                    aria-label="Quantity"
                  />
                )}
              </div>
              <div className="col-span-5 sm:col-span-2">
                <MoneyInput value={l.unitPriceCents} onChange={(c) => update(l.key, { unitPriceCents: c })} ariaLabel="Price" />
              </div>
              <div className="col-span-3 text-right text-sm tabular-nums sm:col-span-1">{money(l.unitPriceCents * l.quantity)}</div>
              <div className="col-span-1 text-right">
                <button
                  type="button"
                  onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label="Remove"
                >
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </div>
            </li>
          ))}
          <li className="flex justify-between px-3 py-2.5 text-sm font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{money(orderLinesTotal(lines))}</span>
          </li>
        </ul>
      )}
    </div>
  );
}

/** Body for POST /api/orders (items) and PUT /api/orders/[id] (items). */
export function orderLinesPayload(lines: OrderLineDraft[]) {
  return lines.map((l) =>
    l.existingId
      ? { kind: "existing" as const, id: l.existingId, quantity: l.quantity, unitPriceCents: l.unitPriceCents }
      : l.identifier
        ? { kind: "unit" as const, identifier: l.identifier, unitPriceCents: l.unitPriceCents }
        : { kind: "variant" as const, variantId: l.variantId, quantity: l.quantity, unitPriceCents: l.unitPriceCents, reserve: l.serialized ? false : l.reserve },
  );
}
