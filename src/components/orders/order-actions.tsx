"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";

type Dialog = "deposit" | "assign" | "cancel" | null;

export function OrderActions({
  orderId,
  currency,
  balanceCents,
  depositCents,
  canCollect,
  needsPhone,
  canCancel,
  paymentMethods,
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
