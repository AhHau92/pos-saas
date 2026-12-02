"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OrderItemsEditor, orderLinesMissingPrice, orderLinesPayload, orderLinesTotal, type OrderLineDraft } from "@/components/orders/order-items-editor";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { ORDER_KIND_LABELS, orderHref, type OrderItemView, type OrderKindValue } from "@/modules/sales/client";

type Dialog = "deposit" | "change" | "cancel" | null;

function toDraft(kind: OrderKindValue, item: OrderItemView): OrderLineDraft {
  const arrived = kind === "PREORDER" ? "Arrived" : item.serialized ? "Reserved" : "Set aside";
  return {
    key: item.id,
    existingId: item.id,
    identifier: null,
    variantId: item.variantId,
    description: item.description,
    sku: item.sku,
    serialized: item.serialized,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    onHand: null,
    state: item.ready ? `${arrived}${item.identifier ? ` ${item.identifier}` : ""}` : "Waiting for stock",
    waiting: !item.ready,
  };
}

export function OrderActions({
  orderId,
  kind,
  currency,
  balanceCents,
  depositCents,
  canCollect,
  canCancel,
  paymentMethods,
  items,
  holdUntil,
  notes,
}: {
  orderId: string;
  kind: OrderKindValue;
  currency: string;
  balanceCents: number;
  depositCents: number;
  /** Every phone of the order is reserved (assigned) */
  canCollect: boolean;
  canCancel: boolean;
  paymentMethods: { id: string; name: string }[];
  items: OrderItemView[];
  /** YYYY-MM-DD or "" */
  holdUntil: string;
  notes: string;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const label = ORDER_KIND_LABELS[kind];
  const [dialog, setDialog] = useState<Dialog>(null);
  const [amountCents, setAmountCents] = useState(0);
  const [methodId, setMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<OrderLineDraft[]>([]);
  const [newHoldUntil, setNewHoldUntil] = useState(holdUntil);
  const [newNotes, setNewNotes] = useState(notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(next: Dialog) {
    setDialog(next);
    setError(null);
    setReference("");
    setReason("");
    setAmountCents(next === "cancel" ? depositCents : 0);
    if (next === "change") {
      setLines(items.map((i) => toDraft(kind, i)));
      setNewHoldUntil(holdUntil);
      setNewNotes(notes);
    }
  }

  async function run(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/orders/${orderId}/${path}`, { body });
      setDialog(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveChange() {
    setError(null);
    if (lines.length === 0) return setError(`A ${label.toLowerCase()} needs at least one item — cancel it instead`);
    if (orderLinesMissingPrice(lines)) return setError("Type the price of every item marked “Enter price”");
    const total = orderLinesTotal(lines);
    if (total < depositCents) return setError(`The deposit paid (${money(depositCents)}) is more than the new total (${money(total)})`);
    setBusy(true);
    try {
      const result = await apiRequest<{ changed: boolean; reprint: boolean }>(`/api/orders/${orderId}`, {
        method: "PUT",
        body: { items: orderLinesPayload(lines), holdUntil: newHoldUntil || null, notes: newNotes.trim() || null },
      });
      setDialog(null);
      if (result.reprint) router.push(`${orderHref(kind, orderId)}?changed=1`);
      else router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const changeTotal = orderLinesTotal(lines);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canCollect ? (
          <Link href={`/pos?order=${orderId}`} className={buttonClass("primary")}>
            <Icon name="pos" className="h-4 w-4" /> Collect at POS
          </Link>
        ) : null}
        <Button variant="secondary" onClick={() => open("change")}>
          Change {label.toLowerCase()}
        </Button>
        {balanceCents > 0 ? (
          <Button variant="secondary" onClick={() => open("deposit")}>
            <Icon name="plus" className="h-4 w-4" /> Add deposit
          </Button>
        ) : null}
        <Link href={`/order-receipt/${orderId}?print=1`} target="_blank" className={buttonClass("secondary")}>
          <Icon name="printer" className="h-4 w-4" /> Deposit receipt
        </Link>
        {canCancel ? (
          <Button variant="danger" onClick={() => open("cancel")}>
            Cancel {label.toLowerCase()}
          </Button>
        ) : null}
      </div>

      <Modal
        open={dialog === "deposit"}
        title="Add deposit"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button loading={busy} onClick={() => run("deposits", { paymentMethodId: methodId, amountCents, reference: reference.trim() || null })}>
              Save {amountCents > 0 ? money(amountCents) : ""}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <Field label="Amount" hint={`Balance now: ${money(balanceCents)}`}>
            <MoneyInput value={amountCents} onChange={setAmountCents} ariaLabel="Amount" />
          </Field>
          <Field label="Paid by">
            <select className={selectClass} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
              {paymentMethods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reference (optional)">
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog === "change"}
        title={`Change ${label.toLowerCase()}`}
        size="xl"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button loading={busy} onClick={saveChange}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            {kind === "RESERVE"
              ? `Add or remove items, change prices. The deposit (${money(depositCents)}) stays on the reservation. Removed phones and accessories go back on sale.`
              : `Add or remove models, change prices. The deposit (${money(depositCents)}) stays on the pre-order. An arrived item that is removed goes back on sale.`}
          </p>
          <OrderItemsEditor kind={kind} currency={currency} lines={lines} onChange={setLines} />
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="text-sm">
              <div className="text-xs font-medium text-slate-700">Balance on collection</div>
              <div className="mt-2 font-semibold tabular-nums">{money(Math.max(0, changeTotal - depositCents))}</div>
            </div>
            <Field label="Keep until" hint="Empty = no date">
              <input type="date" className={inputClass} value={newHoldUntil} onChange={(e) => setNewHoldUntil(e.target.value)} />
            </Field>
            <Field label="Notes">
              <input className={inputClass} value={newNotes} onChange={(e) => setNewNotes(e.target.value)} maxLength={500} />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={dialog === "cancel"}
        title={`Cancel ${label.toLowerCase()}`}
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Keep {label.toLowerCase()}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() =>
                run("cancel", {
                  refundCents: amountCents,
                  paymentMethodId: amountCents > 0 ? methodId : null,
                  reference: reference.trim() || null,
                  reason: reason.trim(),
                })
              }
            >
              Cancel {label.toLowerCase()}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            Deposit paid: <strong>{money(depositCents)}</strong>. Decide how much goes back to the customer — the rest is kept by the shop. Reserved phones and set-aside
            items go back on sale.
          </p>
          <Field label="Refund to the customer" hint={`Shop keeps ${money(Math.max(0, depositCents - amountCents))}`}>
            <MoneyInput value={amountCents} onChange={setAmountCents} ariaLabel="Refund" />
          </Field>
          {amountCents > 0 ? (
            <>
              <Field label="Refund by">
                <select className={selectClass} value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                  {paymentMethods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reference (optional)">
                <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            </>
          ) : null}
          <Field label="Reason">
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer changed mind" maxLength={300} />
          </Field>
        </div>
      </Modal>
    </>
  );
}

/** Items table action: an ordered item arrived — scan its IMEI, or set its quantity aside from stock. */
export function OrderItemArrived({ orderId, item }: { orderId: string; item: OrderItemView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/orders/${orderId}/assign`, { body: { itemId: item.id, identifier: item.serialized ? identifier.trim() : null } });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setOpen(true);
          setIdentifier("");
          setError(null);
        }}
      >
        {item.serialized ? "Arrived — scan IMEI" : "Set aside now"}
      </Button>
      <Modal
        open={open}
        title={item.serialized ? "Assign the phone" : "Set aside from stock"}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button loading={busy} onClick={save}>
              {item.serialized ? "Reserve this phone" : `Set aside ${item.quantity - item.reservedQuantity}`}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          {item.serialized ? (
            <>
              <p className="text-sm text-slate-600">
                Scan the IMEI / serial of the {item.description} that arrived. It must be in stock at this outlet; it becomes Reserved.
              </p>
              <Field label="IMEI / serial">
                <input
                  className={`${inputClass} font-mono`}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void save();
                    }
                  }}
                  autoFocus
                />
              </Field>
            </>
          ) : (
            <p className="text-sm text-slate-600">
              Take {item.quantity - item.reservedQuantity} × {item.description} off sale at this outlet and keep them for this customer.
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
