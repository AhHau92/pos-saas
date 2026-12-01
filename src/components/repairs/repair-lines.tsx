"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge, Table, Td, Th } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { VariantSearchResult } from "@/modules/products/client";
import { REPAIR_LINE_KIND_LABELS, type RepairLineKindValue, type RepairLineView } from "@/modules/sales/client";

/** Charges of a repair job: labour, parts from stock (deducted now), parts bought for the job. */
export function RepairLines({
  jobId,
  currency,
  outletId,
  lines,
  editable,
  lockedReason,
  showCost,
  totals,
  taxLabel,
  taxName,
}: {
  jobId: string;
  currency: string;
  /** Current outlet: stock parts come out of its stock */
  outletId: string;
  lines: RepairLineView[];
  editable: boolean;
  /** Why the charges cannot be changed (e.g. ready for pickup) */
  lockedReason: string | null;
  showCost: boolean;
  totals: { payCents: number; taxCents: number; costCents: number; profitCents: number; vendorCostCents: number };
  /** e.g. "Includes GST" / "Plus GST"; null when the outlet charges no tax */
  taxLabel: string | null;
  /** e.g. "GST"; null when the outlet charges no tax */
  taxName: string | null;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [kind, setKind] = useState<RepairLineKindValue>("LABOUR");
  const [description, setDescription] = useState("");
  const [variant, setVariant] = useState<VariantSearchResult | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [priceCents, setPriceCents] = useState(0);
  const [costCents, setCostCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset(nextKind: RepairLineKindValue = kind) {
    setKind(nextKind);
    setDescription("");
    setVariant(null);
    setQuantity(1);
    setPriceCents(0);
    setCostCents(0);
  }

  async function add() {
    setError(null);
    if (kind === "PART_STOCK" && !variant) return setError("Choose the part from stock");
    if (kind !== "PART_STOCK" && !description.trim()) return setError(kind === "LABOUR" ? "Describe the work" : "Describe the part");
    setBusy(true);
    try {
      await apiRequest(`/api/repairs/${jobId}/lines`, {
        body: {
          kind,
          description: description.trim() || null,
          variantId: kind === "PART_STOCK" ? variant?.variantId : null,
          quantity,
          priceCents,
          costCents: kind === "PART_OTHER" ? costCents : null,
        },
      });
      reset();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(line: RepairLineView) {
    const question =
      line.kind === "PART_STOCK" ? `Remove ${line.description}? It goes back to ${line.outletCode ?? "stock"} (not used).` : `Remove ${line.description}?`;
    if (!window.confirm(question)) return;
    setError(null);
    try {
      await apiRequest(`/api/repairs/${jobId}/lines/${line.id}`, { method: "DELETE" });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div>
      {error ? (
        <div className="px-5 pt-4">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {lines.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">No charges yet. Add the labour and the parts — together they are the quote.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Charge</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Price</Th>
              {showCost ? <Th className="text-right">Cost</Th> : null}
              <Th className="text-right">Total</Th>
              {editable ? <Th /> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l) => (
              <tr key={l.id}>
                <Td>
                  {l.description}
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <Badge tone={l.kind === "LABOUR" ? "blue" : l.kind === "PART_STOCK" ? "indigo" : "gray"}>{REPAIR_LINE_KIND_LABELS[l.kind]}</Badge>
                    {l.sku ? <span>{l.sku}</span> : null}
                    {l.kind === "PART_STOCK" && l.outletCode ? <span>from {l.outletCode} stock</span> : null}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{l.quantity}</Td>
                <Td className="text-right tabular-nums">{money(l.priceCents)}</Td>
                {showCost ? <Td className="text-right tabular-nums text-slate-500">{l.kind === "LABOUR" ? "—" : money(l.costCents)}</Td> : null}
                <Td className="text-right tabular-nums">{money(l.priceCents * l.quantity)}</Td>
                {editable ? (
                  <Td className="text-right">
                    <button type="button" onClick={() => remove(l)} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Remove">
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </Td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <dl className="space-y-1 border-t border-slate-100 px-5 py-3 text-sm">
        <div className="flex justify-between text-base font-semibold">
          <dt>Customer pays</dt>
          <dd className="tabular-nums">{money(totals.payCents)}</dd>
        </div>
        {taxLabel && totals.taxCents > 0 ? (
          <div className="flex justify-between text-xs text-slate-500">
            <dt>{taxLabel}</dt>
            <dd className="tabular-nums">{money(totals.taxCents)}</dd>
          </div>
        ) : null}
        {showCost ? (
          <>
            {totals.vendorCostCents > 0 ? (
              <div className="flex justify-between text-slate-600">
                <dt>Outside repairer cost</dt>
                <dd className="tabular-nums">{money(totals.vendorCostCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between text-slate-600">
              <dt>Our cost (parts + repairer)</dt>
              <dd className="tabular-nums">{money(totals.costCents)}</dd>
            </div>
            <div className={`flex justify-between ${totals.profitCents < 0 ? "text-rose-700" : "text-emerald-700"}`}>
              <dt>{taxName && totals.taxCents > 0 ? `Gross profit (excl. ${taxName})` : "Gross profit"}</dt>
              <dd className="tabular-nums">{money(totals.profitCents)}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {editable ? (
        <div className="space-y-3 border-t border-slate-100 px-5 py-4">
          <div className="flex flex-wrap gap-2 text-sm">
            {(Object.keys(REPAIR_LINE_KIND_LABELS) as RepairLineKindValue[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => reset(k)}
                className={`rounded-full border px-3 py-1 ${kind === k ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
              >
                + {REPAIR_LINE_KIND_LABELS[k]}
              </button>
            ))}
          </div>
          {kind === "PART_STOCK" ? (
            <div>
              {variant ? (
                <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{variant.label}</span>
                    <span className="text-slate-500">
                      {" "}
                      · {variant.sku}
                      {variant.onHand !== null ? ` · ${variant.onHand} in stock here` : ""}
                    </span>
                  </span>
                  <button type="button" className="text-xs text-indigo-600 underline" onClick={() => setVariant(null)}>
                    Change
                  </button>
                </div>
              ) : (
                <VariantPicker
                  currency={currency}
                  outletId={outletId}
                  types={["NON_SERIALIZED"]}
                  placeholder="Search the part (screen, battery …) by name or SKU"
                  onSelect={(v) => {
                    setVariant(v);
                    setPriceCents(v.priceCents);
                  }}
                />
              )}
              <p className="mt-1 text-xs text-slate-500">Taken out of this outlet&apos;s stock now. Remove the line if the part is not used — it goes back.</p>
            </div>
          ) : (
            <Field label={kind === "LABOUR" ? "Work" : "Part"}>
              <input
                className={inputClass}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={160}
                placeholder={kind === "LABOUR" ? "e.g. Screen replacement" : "e.g. Charging port (bought from supplier)"}
              />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            {kind !== "LABOUR" ? (
              <Field label="Qty">
                <input
                  type="number"
                  min={1}
                  max={100}
                  className={inputClass}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Math.min(100, Math.floor(Number(e.target.value) || 1))))}
                />
              </Field>
            ) : null}
            <Field label="Customer pays, each" hint="0 if included in the labour">
              <MoneyInput value={priceCents} onChange={setPriceCents} ariaLabel="Price" />
            </Field>
            {kind === "PART_OTHER" ? (
              <Field label="We paid, each">
                <MoneyInput value={costCents} onChange={setCostCents} ariaLabel="Cost" />
              </Field>
            ) : null}
            <div className="flex items-end">
              <Button onClick={add} loading={busy}>
                <Icon name="plus" className="h-4 w-4" /> Add
              </Button>
            </div>
          </div>
        </div>
      ) : lockedReason ? (
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{lockedReason}</p>
      ) : null}
    </div>
  );
}
