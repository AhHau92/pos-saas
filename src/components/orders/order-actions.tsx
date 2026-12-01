"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OrderItemPicker, type OrderItemMode, type PickedOrderItem } from "@/components/orders/order-item-picker";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

type Dialog = "deposit" | "assign" | "change" | "cancel" | null;

/** The order as it is now (for the Change dialog) */
export type OrderEditable = {
  outletId: string;
  description: string;
  /** IMEI / serial of the reserved phone; null = pre-order or accessory */
  identifier: string | null;
  stockUnitId: string | null;
  serialized: boolean;
  priceCents: number;
  /** YYYY-MM-DD or "" */
  holdUntil: string;
  notes: string;
};

export function OrderActions({
  orderId,
  currency,
  balanceCents,
  depositCents,
  canCollect,
  needsPhone,
  canCancel,
  paymentMethods,
  editable,
}: {
  orderId: string;
  currency: string;
  balanceCents: number;
  depositCents: number;
  /** Phone reserved (or accessory) and the order is at this outlet */
  canCollect: boolean;
  /** Pre-order of a phone that has not been assigned */
  needsPhone: boolean;
  canCancel: boolean;
  paymentMethods: { id: string; name: string }[];
  editable: OrderEditable;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [amountCents, setAmountCents] = useState(0);
  const [methodId, setMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Change dialog
  const [changeItem, setChangeItem] = useState(false);
  const [itemMode, setItemMode] = useState<OrderItemMode>("reserve");
  const [picked, setPicked] = useState<PickedOrderItem | null>(null);
  const [priceCents, setPriceCents] = useState(editable.priceCents);
  const [holdUntil, setHoldUntil] = useState(editable.holdUntil);
  const [notes, setNotes] = useState(editable.notes);

  function openChange() {
    open("change");
    setChangeItem(false);
    setItemMode("reserve");
    setPicked(null);
    setPriceCents(editable.priceCents);
    setHoldUntil(editable.holdUntil);
    setNotes(editable.notes);
  }

  async function saveChange() {
    setError(null);
    if (changeItem && !picked) return setError("Scan the new phone or choose the model — or keep the current item");
    if (priceCents < depositCents) return setError(`The deposit paid (${money(depositCents)}) is more than the new price`);
    setBusy(true);
    try {
      const result = await apiRequest<{ changed: boolean; reprint: boolean }>(`/api/orders/${orderId}`, {
        method: "PUT",
        body: {
          item: !changeItem || !picked ? { kind: "keep" } : picked.kind === "unit" ? { kind: "unit", identifier: picked.identifier } : { kind: "variant", variantId: picked.variantId },
          priceCents,
          holdUntil: holdUntil || null,
          notes: notes.trim() || null,
        },
      });
      setDialog(null);
      if (result.reprint) router.push(`/orders/${orderId}?changed=1`);
      else router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function open(next: Dialog) {
    setDialog(next);
    setError(null);
    setReference("");
    setIdentifier("");
    setReason("");
    setAmountCents(next === "cancel" ? depositCents : 0);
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

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canCollect ? (
          <Link href={`/pos?order=${orderId}`} className={buttonClass("primary")}>
            <Icon name="pos" className="h-4 w-4" /> Collect at POS
          </Link>
        ) : null}
        {needsPhone ? (
          <Button onClick={() => open("assign")}>
            <Icon name="phone" className="h-4 w-4" /> Phone arrived — assign IMEI
          </Button>
        ) : null}
        <Button variant="secondary" onClick={openChange}>
          Change order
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
            Cancel order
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
        open={dialog === "assign"}
        title="Assign the phone"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button loading={busy} onClick={() => run("assign", { identifier: identifier.trim() })}>
              Reserve this phone
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">Scan the IMEI of the phone that arrived. It must be the same SKU and in stock at this outlet; it becomes Reserved.</p>
          <Field label="IMEI / serial">
            <input className={`${inputClass} font-mono`} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoFocus />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog === "change"}
        title="Change order"
        size="lg"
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
          <div>
            <div className="mb-1 text-xs font-medium text-slate-700">Item</div>
            {!changeItem ? (
              <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{editable.description}</span>
                  <span className="block text-slate-600">
                    {editable.identifier ? <span className="font-mono">{editable.identifier}</span> : editable.serialized ? "Pre-order — no phone assigned yet" : ""}
                  </span>
                </span>
                <Button variant="secondary" size="sm" onClick={() => setChangeItem(true)}>
                  Change item
                </Button>
              </div>
            ) : (
              <div className="space-y-2 rounded-md border border-indigo-100 p-3">
                <OrderItemPicker
                  currency={currency}
                  outletId={editable.outletId}
                  mode={itemMode}
                  onModeChange={setItemMode}
                  currentUnitId={editable.stockUnitId}
                  onPick={(item) => {
                    setPicked(item);
                    if (item) setPriceCents(item.priceCents);
                  }}
                />
                <p className="text-xs text-slate-500">
                  The deposit stays on the order. {editable.identifier ? `${editable.identifier} goes back on sale.` : ""}
                </p>
                <button
                  type="button"
                  className="text-xs text-indigo-600 underline"
                  onClick={() => {
                    setChangeItem(false);
                    setPicked(null);
                    setPriceCents(editable.priceCents);
                  }}
                >
                  Keep {editable.description}
                </button>
              </div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Agreed price" hint={`Deposit paid ${money(depositCents)} · balance ${money(Math.max(0, priceCents - depositCents))}`}>
              <MoneyInput value={priceCents} onChange={setPriceCents} ariaLabel="Agreed price" />
            </Field>
            <Field label="Keep until" hint="Empty = no date">
              <input type="date" className={inputClass} value={holdUntil} onChange={(e) => setHoldUntil(e.target.value)} />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </Field>
          </div>
        </div>
      </Modal>

      <Modal
        open={dialog === "cancel"}
        title="Cancel order"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Keep order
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
              Cancel order
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            Deposit paid: <strong>{money(depositCents)}</strong>. Decide how much goes back to the customer — the rest is kept by the shop. A reserved phone goes back on sale.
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
