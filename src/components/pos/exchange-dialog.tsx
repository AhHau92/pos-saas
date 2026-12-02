"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert, Badge } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/time";
import { refundAmountForLine, warrantyText, type ExchangeLine, type ExchangeSaleView } from "@/modules/sales/client";

export type ExchangeDisposition = "RESTOCK" | "DEFECTIVE";

/** What the customer brings back, applied to the sale being rung up. */
export type PosExchange = {
  sale: ExchangeSaleView;
  items: { saleItemId: string; quantity: number; disposition: ExchangeDisposition }[];
  reason: string;
  /** What the items brought back are worth (what was paid for them) */
  creditCents: number;
  /** For the totals panel, e.g. "iPhone 15 128GB Black" or "3 items" */
  summary: string;
  /** Phones brought back — they cannot be the replacement */
  stockUnitIds: string[];
};

type Choice = { selected: boolean; quantity: number; disposition: ExchangeDisposition };

const remainingOf = (line: ExchangeLine) => line.quantity - line.refundedQuantity;

function lineCredit(line: ExchangeLine, quantity: number): number {
  try {
    return refundAmountForLine(line, quantity);
  } catch {
    return 0;
  }
}

function defaultChoices(view: ExchangeSaleView): Record<string, Choice> {
  const choices: Record<string, Choice> = {};
  for (const line of view.lines) {
    choices[line.saleItemId] = {
      // the scanned phone (or the only item on the receipt) is ticked
      selected: view.lines.length === 1 || line.saleItemId === view.matchedSaleItemId,
      quantity: 1,
      // faulty is the safe default: a good item put back as faulty can be released later, not the other way round
      disposition: "DEFECTIVE",
    };
  }
  return choices;
}

export function ExchangeDialog({
  currency,
  initialQuery,
  value,
  onApply,
  onRemove,
  onClose,
}: {
  currency: string;
  /** Look this up as soon as the dialog opens (receipt no. from "Exchange at the POS" on a sale) */
  initialQuery: string | null;
  /** The exchange already applied (editing it) */
  value: PosExchange | null;
  onApply: (exchange: PosExchange) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const money = (cents: number) => formatMoney(cents, currency);
  const [query, setQuery] = useState(value ? value.sale.number : (initialQuery ?? ""));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ExchangeSaleView | null>(value?.sale ?? null);
  const [choices, setChoices] = useState<Record<string, Choice>>(() => {
    if (!value) return {};
    const chosen = new Map(value.items.map((i) => [i.saleItemId, i]));
    const base = defaultChoices(value.sale);
    for (const line of value.sale.lines) {
      const item = chosen.get(line.saleItemId);
      base[line.saleItemId] = item
        ? { selected: true, quantity: item.quantity, disposition: item.disposition }
        : { ...base[line.saleItemId], selected: false };
    }
    return base;
  });
  const [reason, setReason] = useState(value?.reason ?? "");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const autoLooked = useRef(false);

  async function lookup(text: string) {
    const q = text.trim();
    if (!q) return;
    setLoading(true);
    setError(null);
    try {
      const found = await apiRequest<ExchangeSaleView>(`/api/exchange/lookup?q=${encodeURIComponent(q)}`);
      setView(found);
      setChoices(defaultChoices(found));
    } catch (err) {
      setView(null);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (autoLooked.current) return;
    autoLooked.current = true;
    if (!value && initialQuery?.trim()) void lookup(initialQuery);
    else window.setTimeout(() => inputRef.current?.focus(), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = useMemo(
    () =>
      (view?.lines ?? [])
        .map((line) => ({ line, choice: choices[line.saleItemId] }))
        .filter((x): x is { line: ExchangeLine; choice: Choice } => Boolean(x.choice?.selected && x.choice.quantity > 0)),
    [view, choices],
  );
  const creditCents = chosen.reduce((s, x) => s + lineCredit(x.line, x.choice.quantity), 0);

  function setChoice(saleItemId: string, patch: Partial<Choice>) {
    setChoices((c) => ({ ...c, [saleItemId]: { ...c[saleItemId], ...patch } }));
  }

  function apply() {
    if (!view || view.problem) return;
    if (chosen.length === 0) {
      setError("Tick what the customer brings back");
      return;
    }
    const count = chosen.reduce((s, x) => s + x.choice.quantity, 0);
    onApply({
      sale: view,
      items: chosen.map((x) => ({ saleItemId: x.line.saleItemId, quantity: x.choice.quantity, disposition: x.choice.disposition })),
      reason: reason.trim(),
      creditCents,
      summary: count === 1 ? chosen[0].line.description : `${count} items`,
      stockUnitIds: chosen.map((x) => x.line.stockUnitId).filter((id): id is string => Boolean(id)),
    });
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void lookup(query);
  }

  return (
    <Modal
      open
      title="Exchange · what the customer brings back"
      onClose={onClose}
      size="xl"
      footer={
        <>
          {value ? (
            <Button variant="secondary" onClick={onRemove}>
              Remove exchange
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply} disabled={!view || Boolean(view.problem) || chosen.length === 0}>
            <Icon name="check" className="h-4 w-4" /> Use {money(creditCents)} for the new item
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <form onSubmit={onSubmit} className="flex gap-2">
          <input
            ref={inputRef}
            className={inputClass}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Scan the IMEI, or type the receipt number (e.g. HQ-2026-000012)"
            aria-label="IMEI or receipt number"
          />
          <Button type="submit" variant="secondary" loading={loading}>
            <Icon name="search" className="h-4 w-4" /> Find
          </Button>
        </form>
        {error ? <Alert>{error}</Alert> : null}

        {view ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <div>
                <span className="font-semibold">{view.number}</span>
                <span className="text-slate-500">
                  {" "}
                  · sold {formatDate(view.createdAt)} at {view.outletCode}
                  {view.customer ? ` · ${view.customer.name}` : ""}
                </span>
              </div>
            </div>
            {view.problem ? <Alert tone="amber">{view.problem}</Alert> : null}
            {view.lines.length === 0 ? (
              <p className="text-sm text-slate-500">Everything on this receipt was brought back already.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {view.lines.map((line) => {
                  const choice = choices[line.saleItemId];
                  const remaining = remainingOf(line);
                  const warranty = line.warranty;
                  return (
                    <li key={line.saleItemId} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                      <label className="flex min-w-0 flex-1 items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={Boolean(choice?.selected)}
                          disabled={Boolean(view.problem)}
                          onChange={(e) => setChoice(line.saleItemId, { selected: e.target.checked })}
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-slate-900">{line.description}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            {line.imei ? <span className="font-mono">{line.imei}</span> : null}
                            {remaining > 1 ? <span>{remaining} can be brought back</span> : null}
                            <Badge tone={warranty.state === "ACTIVE" ? "green" : warranty.state === "EXPIRED" ? "amber" : "gray"}>
                              {warrantyText(warranty)}
                            </Badge>
                          </span>
                        </span>
                      </label>
                      {remaining > 1 ? (
                        <input
                          type="number"
                          min={1}
                          max={remaining}
                          value={choice?.quantity ?? 1}
                          onChange={(e) =>
                            setChoice(line.saleItemId, { quantity: Math.max(1, Math.min(remaining, Math.floor(Number(e.target.value)) || 1)) })
                          }
                          className={`${inputClass} w-20 text-center`}
                          aria-label="Quantity brought back"
                        />
                      ) : null}
                      <select
                        value={choice?.disposition ?? "DEFECTIVE"}
                        onChange={(e) => setChoice(line.saleItemId, { disposition: e.target.value === "RESTOCK" ? "RESTOCK" : "DEFECTIVE" })}
                        className={`${selectClass} w-44`}
                        aria-label="Condition"
                      >
                        <option value="DEFECTIVE">Defective</option>
                        <option value="RESTOCK">Back to stock</option>
                      </select>
                      <span className="w-24 text-right tabular-nums text-slate-700">
                        {choice?.selected ? money(lineCredit(line, choice.quantity)) : "—"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">Reason (printed on the refund)</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={inputClass}
                placeholder="e.g. no sound from speaker (warranty)"
                maxLength={200}
              />
            </label>
            <p className="text-xs text-slate-500">
              What they paid for it pays for the new item. If the new item costs more, the customer pays the difference; if it costs less,
              you pay the difference back. Defective items do not go back into sellable stock.
            </p>
          </div>
        ) : !error && !loading ? (
          <p className="text-sm text-slate-500">Find the sale of the item the customer brings back.</p>
        ) : null}
      </div>
    </Modal>
  );
}
