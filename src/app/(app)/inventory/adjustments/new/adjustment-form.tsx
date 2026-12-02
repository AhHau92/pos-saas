"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toIncomingUnits, UnitEntry, type UnitDraft } from "@/components/inventory/unit-entry";
import { VariantPicker } from "@/components/variant-picker";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import {
  ADJUSTMENT_REASON_OPTIONS,
  HOLD_REASONS,
  identifierKey,
  parseIdentifierInput,
  UNIT_GRADES,
  unitStatusText,
  type UnitStatus,
} from "@/modules/inventory/client";
import type { VariantSearchResult } from "@/modules/products/client";

type Kind = "STOCK_IN" | "STOCK_OUT" | "UNIT_STATUS" | "CHANGE_SKU";
type Action = "MARK_DEFECTIVE" | "WRITE_OFF" | "RESTORE" | "SEND_TO_REPAIR" | "PUT_ON_HOLD" | "BACK_TO_STOCK";

type UnitInfo = {
  id: string;
  imei: string | null;
  serialNumber: string | null;
  status: UnitStatus;
  statusNote: string | null;
  outletCode: string;
  label: string;
  sku: string;
  variantId: string;
};

/** Statuses whose model / condition can be changed (same as the server's changeUnitVariant) */
const MODEL_CHANGEABLE: UnitStatus[] = ["IN_STOCK", "ON_HOLD", "DEFECTIVE", "IN_REPAIR"];

const ACTIONS: { value: Action; label: string; from: UnitStatus[]; reason: string }[] = [
  { value: "SEND_TO_REPAIR", label: "Send to repair (not for sale)", from: ["IN_STOCK", "DEFECTIVE"], reason: "REPAIR" },
  { value: "PUT_ON_HOLD", label: "Put on hold (not for sale)", from: ["IN_STOCK"], reason: "HOLD" },
  { value: "BACK_TO_STOCK", label: "Back to stock (for sale again)", from: ["IN_REPAIR", "ON_HOLD"], reason: "REPAIRED" },
  { value: "MARK_DEFECTIVE", label: "Mark as defective", from: ["IN_STOCK", "IN_REPAIR", "ON_HOLD"], reason: "DAMAGED" },
  { value: "WRITE_OFF", label: "Write off (lost / scrapped / seized)", from: ["IN_STOCK", "DEFECTIVE", "ON_HOLD"], reason: "LOST" },
  { value: "RESTORE", label: "Restore to stock (repaired / found)", from: ["DEFECTIVE", "WRITTEN_OFF"], reason: "REPAIRED" },
];

export function AdjustmentForm({
  outlets,
  defaultOutletId,
  currency,
  initialIdentifier,
  initialKind,
}: {
  outlets: { id: string; code: string; name: string }[];
  defaultOutletId: string;
  currency: string;
  /** Open on "IMEI status" (or initialKind) with this IMEI looked up (from the IMEI page) */
  initialIdentifier?: string;
  initialKind?: Kind;
}) {
  const [kind, setKind] = useState<Kind>(initialKind ?? (initialIdentifier ? "UNIT_STATUS" : "STOCK_IN"));
  const [outletId, setOutletId] = useState(defaultOutletId);
  const [reason, setReason] = useState("OPENING_STOCK");
  const [note, setNote] = useState("");
  const [variant, setVariant] = useState<VariantSearchResult | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [unitCostCents, setUnitCostCents] = useState(0);
  const [units, setUnits] = useState<UnitDraft[]>([]);
  const [identifier, setIdentifier] = useState("");
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [action, setAction] = useState<Action>("MARK_DEFECTIVE");
  /** Repairer (send to repair) / detail (hold) */
  const [statusNote, setStatusNote] = useState("");
  const [holdReason, setHoldReason] = useState<string>(HOLD_REASONS[0].value);
  /** CHANGE_SKU: units to move to another model / condition */
  const [changeUnits, setChangeUnits] = useState<UnitInfo[]>([]);
  const [changeText, setChangeText] = useState("");
  const [changeMessages, setChangeMessages] = useState<string[]>([]);
  const [ownPrice, setOwnPrice] = useState(false);
  const [priceCents, setPriceCents] = useState(0);
  /** "KEEP" = leave the grade as it is, "" = no grade */
  const [grade, setGrade] = useState("KEEP");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const serialized = variant?.productType === "SERIALIZED";

  function switchKind(next: Kind) {
    setKind(next);
    setVariant(null);
    setUnit(null);
    setError(null);
    setSuccess(null);
    setReason(next === "STOCK_IN" ? "OPENING_STOCK" : next === "CHANGE_SKU" ? "SKU_CHANGE" : "DAMAGED");
    setChangeUnits([]);
    setChangeMessages([]);
  }

  function chooseVariant(v: VariantSearchResult) {
    setVariant(v);
    setUnitCostCents(v.costCents);
    setQuantity(1);
    setUnits([]);
  }

  useEffect(() => {
    if (!initialIdentifier) return;
    if (initialKind === "CHANGE_SKU") {
      setReason("SKU_CHANGE");
      void addChangeUnits(initialIdentifier);
    } else void lookupUnit(initialIdentifier);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialIdentifier]);

  async function addChangeUnits(text: string) {
    const parsed = parseIdentifierInput(text);
    const messages = [...parsed.errors];
    const added: UnitInfo[] = [];
    const known = new Set(changeUnits.map((u) => u.id));
    for (const id of parsed.identifiers) {
      const value = identifierKey(id);
      try {
        const found = await apiRequest<UnitInfo>(`/api/inventory/units/lookup?identifier=${encodeURIComponent(value)}`);
        if (known.has(found.id)) {
          messages.push(`${value} is already in the list`);
          continue;
        }
        if (!MODEL_CHANGEABLE.includes(found.status)) {
          messages.push(`${value} is ${unitStatusText(found.status).toLowerCase()} — its model cannot be changed`);
          continue;
        }
        known.add(found.id);
        added.push(found);
      } catch (err) {
        messages.push(errorMessage(err));
      }
    }
    if (added.length > 0) setChangeUnits((list) => [...list, ...added]);
    setChangeMessages(messages);
    setChangeText(parsed.invalidTokens.join("\n"));
  }

  async function lookupUnit(value?: string) {
    setError(null);
    setUnit(null);
    const query = (value ?? identifier).trim();
    if (value) setIdentifier(value);
    if (!query) return;
    try {
      const found = await apiRequest<UnitInfo>(`/api/inventory/units/lookup?identifier=${encodeURIComponent(query)}`);
      setUnit(found);
      const firstAllowed = ACTIONS.find((a) => a.from.includes(found.status));
      if (firstAllowed) {
        setAction(firstAllowed.value);
        setReason(firstAllowed.reason);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      let body: Record<string, unknown>;
      if (kind === "CHANGE_SKU") {
        if (changeUnits.length === 0) throw new Error("Scan at least one IMEI / serial number");
        if (!variant) throw new Error("Choose the new model / condition");
        const same = changeUnits.find((u) => u.variantId === variant.variantId);
        if (same) throw new Error(`${same.imei ?? same.serialNumber} is already ${variant.label}`);
        body = {
          kind,
          reason,
          note: note || null,
          identifiers: changeUnits.map((u) => u.imei ?? u.serialNumber).join("\n"),
          toVariantId: variant.variantId,
          priceCents: ownPrice ? priceCents : null,
          ...(grade === "KEEP" ? {} : { grade: grade || null }),
        };
      } else if (kind === "UNIT_STATUS") {
        if (!unit) throw new Error("Look up the IMEI first");
        let note2: string | null = null;
        if (action === "SEND_TO_REPAIR") {
          if (!statusNote.trim()) throw new Error("Enter where the phone is repaired (e.g. In-house, or the repair shop's name)");
          note2 = statusNote.trim();
        } else if (action === "PUT_ON_HOLD") {
          const label = HOLD_REASONS.find((r) => r.value === holdReason)?.label ?? "On hold";
          note2 = statusNote.trim() ? `${label} – ${statusNote.trim()}` : label;
        } else if (statusNote.trim()) note2 = statusNote.trim();
        body = { kind, reason, note: note || null, stockUnitId: unit.id, action, statusNote: note2 };
      } else {
        if (!variant) throw new Error("Choose a product");
        if (kind === "STOCK_IN" && serialized) {
          if (units.length === 0) throw new Error("Scan at least one IMEI / serial number");
          body = {
            kind,
            reason,
            note: note || null,
            outletId,
            variantId: variant.variantId,
            unitCostCents,
            units: toIncomingUnits(units),
          };
        } else {
          body = {
            kind,
            reason,
            note: note || null,
            outletId,
            variantId: variant.variantId,
            quantity,
            unitCostCents: kind === "STOCK_IN" ? unitCostCents : undefined,
          };
        }
      }
      const result = await apiRequest<{ number: string }>("/api/inventory/adjustments", { body });
      setSuccess(`Saved as ${result.number}`);
      setVariant(null);
      setUnits([]);
      setUnit(null);
      setChangeUnits([]);
      setChangeMessages([]);
      setOwnPrice(false);
      setGrade("KEEP");
      setIdentifier("");
      setNote("");
      setStatusNote("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const tabs: { value: Kind; label: string }[] = [
    { value: "STOCK_IN", label: "Stock in" },
    { value: "STOCK_OUT", label: "Stock out (accessories)" },
    { value: "UNIT_STATUS", label: "IMEI status" },
    { value: "CHANGE_SKU", label: "Change model / condition" },
  ];

  return (
    <Card className="max-w-3xl">
      <div className="flex border-b border-slate-100 px-2">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => switchKind(t.value)}
            className={`border-b-2 px-4 py-3 text-sm font-medium ${
              kind === t.value ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="space-y-4 px-5 py-5">
        {error ? <Alert>{error}</Alert> : null}
        {success ? (
          <Alert tone="green">
            {success} ·{" "}
            <Link href="/inventory/movements" className="underline">
              view stock ledger
            </Link>
          </Alert>
        ) : null}

        {kind === "CHANGE_SKU" ? (
          <>
            <p className="text-sm text-slate-600">
              Move IMEI units to another model or condition — e.g. a new phone that was activated (now “used”), or the wrong
              model was received. Cost and history stay with the unit.
            </p>
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700">IMEI / serial numbers</span>
              <div className="flex items-start gap-2">
                <textarea
                  className={`${inputClass} font-mono`}
                  rows={2}
                  value={changeText}
                  spellCheck={false}
                  placeholder={"Scan here (one by one), or paste a list"}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value.length - changeText.length > 1) void addChangeUnits(value);
                    else setChangeText(value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addChangeUnits(changeText);
                    }
                  }}
                />
                <Button variant="secondary" onClick={() => void addChangeUnits(changeText)}>
                  Add
                </Button>
              </div>
              {changeMessages.length > 0 ? (
                <ul className="mt-1 space-y-0.5 text-xs text-rose-600">
                  {changeMessages.slice(0, 6).map((m, index) => (
                    <li key={index}>{m}</li>
                  ))}
                </ul>
              ) : null}
              {changeUnits.length > 0 ? (
                <div className="mt-3 overflow-x-auto rounded-md border border-slate-200">
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                      <tr>
                        <th className="px-3 py-1.5 font-medium">IMEI / Serial</th>
                        <th className="px-3 py-1.5 font-medium">Now</th>
                        <th className="px-3 py-1.5 font-medium">Outlet</th>
                        <th className="w-10 px-2 py-1.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {changeUnits.map((u) => (
                        <tr key={u.id}>
                          <td className="px-3 py-1.5 font-mono text-xs">{u.imei ?? u.serialNumber}</td>
                          <td className="px-3 py-1.5">
                            <div>{u.label}</div>
                            <div className="text-xs text-slate-500">
                              {u.sku}
                              {u.status !== "IN_STOCK" ? ` · ${unitStatusText(u.status, u.statusNote)}` : ""}
                            </div>
                          </td>
                          <td className="px-3 py-1.5 text-xs">{u.outletCode}</td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              className="text-xs text-slate-400 hover:text-rose-600"
                              onClick={() => setChangeUnits((list) => list.filter((x) => x.id !== u.id))}
                              aria-label="Remove"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700">New model / condition</span>
              {variant ? (
                <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{variant.label}</span> <span className="text-slate-500">· {variant.sku}</span>{" "}
                    <span className="text-slate-500">· price {formatMoney(variant.priceCents, currency)}</span>
                  </span>
                  <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => setVariant(null)}>
                    Change
                  </button>
                </div>
              ) : (
                <VariantPicker currency={currency} types={["SERIALIZED"]} onSelect={setVariant} placeholder="Search the new model / SKU…" />
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Reason">
                <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)}>
                  {ADJUSTMENT_REASON_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Grade">
                <select className={selectClass} value={grade} onChange={(e) => setGrade(e.target.value)}>
                  <option value="KEEP">Keep as it is</option>
                  <option value="">No grade</option>
                  {UNIT_GRADES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <input type="checkbox" className="h-4 w-4 rounded border-slate-300 accent-indigo-600" checked={ownPrice} onChange={(e) => setOwnPrice(e.target.checked)} />
                  Own selling price
                </label>
                {ownPrice ? (
                  <MoneyInput value={priceCents} onChange={setPriceCents} ariaLabel="Selling price of these units" />
                ) : (
                  <p className="text-xs text-slate-500">Uses the new model&apos;s price</p>
                )}
              </div>
            </div>
          </>
        ) : kind !== "UNIT_STATUS" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Outlet">
                <select className={selectClass} value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} · {o.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reason">
                <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)}>
                  {ADJUSTMENT_REASON_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Product">
              {variant ? (
                <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{variant.label}</span> <span className="text-slate-500">· {variant.sku}</span>{" "}
                    {serialized ? <Badge tone="indigo">IMEI</Badge> : null}
                  </span>
                  <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => setVariant(null)}>
                    Change
                  </button>
                </div>
              ) : (
                <VariantPicker
                  currency={currency}
                  outletId={outletId}
                  types={kind === "STOCK_OUT" ? ["NON_SERIALIZED"] : ["SERIALIZED", "NON_SERIALIZED"]}
                  onSelect={chooseVariant}
                  showCost
                />
              )}
            </Field>

            {variant && kind === "STOCK_IN" && serialized ? (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-700">
                  <span>IMEI / serial numbers</span>
                  <span className="tabular-nums text-slate-500">
                    {units.length} unit{units.length === 1 ? "" : "s"} · {formatMoney(units.length * unitCostCents, currency)}
                  </span>
                </div>
                <UnitEntry units={units} onChange={setUnits} withCondition={variant.condition !== "NEW"} />
              </div>
            ) : null}

            {variant && !(kind === "STOCK_IN" && serialized) ? (
              <Field label="Quantity">
                <input
                  type="number"
                  min={1}
                  className={`${inputClass} w-32`}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                />
              </Field>
            ) : null}

            {variant && kind === "STOCK_IN" ? (
              <Field label="Unit cost" hint="Used for stock value and profit reports">
                <MoneyInput className="w-40" value={unitCostCents} onChange={setUnitCostCents} ariaLabel="Unit cost" />
              </Field>
            ) : null}
          </>
        ) : (
          <>
            <Field label="IMEI / serial number">
              <div className="flex gap-2">
                <input
                  className={`${inputClass} font-mono`}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void lookupUnit();
                    }
                  }}
                  placeholder="Scan IMEI…"
                />
                <Button variant="secondary" onClick={() => lookupUnit()}>
                  Find
                </Button>
              </div>
            </Field>
            {unit ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <div className="font-medium">{unit.label}</div>
                <div className="text-slate-600">
                  {unit.imei ?? unit.serialNumber} · {unit.outletCode} · {unitStatusText(unit.status, unit.statusNote)}
                </div>
              </div>
            ) : null}
            {unit ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Action">
                  <select
                    className={selectClass}
                    value={action}
                    onChange={(e) => {
                      const next = ACTIONS.find((a) => a.value === e.target.value);
                      if (next) {
                        setAction(next.value);
                        setReason(next.reason);
                      }
                    }}
                  >
                    {ACTIONS.filter((a) => a.from.includes(unit.status)).map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Reason">
                  <select className={selectClass} value={reason} onChange={(e) => setReason(e.target.value)}>
                    {ADJUSTMENT_REASON_OPTIONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : null}
            {unit && ACTIONS.some((a) => a.from.includes(unit.status)) && action === "SEND_TO_REPAIR" ? (
              <Field label="Repaired by" hint="In-house, or the outside repair shop / supplier. Shown on the IMEI until it is back in stock.">
                <input
                  className={inputClass}
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="e.g. In-house, or Ah Seng Phone Repair"
                  maxLength={100}
                />
              </Field>
            ) : null}
            {unit && ACTIONS.some((a) => a.from.includes(unit.status)) && action === "PUT_ON_HOLD" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Why">
                  <select className={selectClass} value={holdReason} onChange={(e) => setHoldReason(e.target.value)}>
                    {HOLD_REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Details (optional)">
                  <input
                    className={inputClass}
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    placeholder="e.g. case no. / until 15 Dec"
                    maxLength={60}
                  />
                </Field>
              </div>
            ) : null}
            {unit && unit.status === "RESERVED" ? (
              <Alert tone="amber">This phone is reserved for a customer order — cancel or complete the order to change it.</Alert>
            ) : unit && !ACTIONS.some((a) => a.from.includes(unit.status)) ? (
              <Alert tone="amber">No manual action is possible while the unit is {unitStatusText(unit.status).toLowerCase()}.</Alert>
            ) : null}
          </>
        )}

        <Field label="Note (optional)">
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex justify-end">
          <Button onClick={submit} loading={busy}>
            Save adjustment
          </Button>
        </div>
      </div>
    </Card>
  );
}
