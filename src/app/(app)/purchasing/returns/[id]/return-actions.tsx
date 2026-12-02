"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { parseIdentifierInput } from "@/modules/inventory/client";
import {
  SUPPLIER_RETURN_OUTCOME_LABELS,
  SUPPLIER_RETURN_OUTCOMES,
  type SupplierReturnOutcomeValue,
} from "@/modules/purchasing/client";

type Item = {
  id: string;
  description: string;
  imei: string | null;
  isUnit: boolean;
  quantity: number;
  creditCents: number;
};

type Answer = { outcome: SupplierReturnOutcomeValue | ""; replacement: string };

export function SupplierReturnActions({
  id,
  status,
  canManage,
  items,
  currency,
}: {
  id: string;
  status: string;
  canManage: boolean;
  items: Item[];
  currency: string;
}) {
  const router = useRouter();
  const [settling, setSettling] = useState(false);
  const [answers, setAnswers] = useState<Record<string, Answer>>(() =>
    Object.fromEntries(items.map((i) => [i.id, { outcome: "", replacement: "" }])),
  );
  const [credited, setCredited] = useState<number | null>(null);
  const [creditNoteNo, setCreditNoteNo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"settle" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const money = (c: number) => formatMoney(c, currency);

  const expectedCredit = items.reduce((s, i) => s + (answers[i.id]?.outcome === "CREDIT" ? i.quantity * i.creditCents : 0), 0);
  const anyCredit = items.some((i) => answers[i.id]?.outcome === "CREDIT");

  function setAll(outcome: SupplierReturnOutcomeValue) {
    setAnswers((a) => Object.fromEntries(items.map((i) => [i.id, { ...a[i.id], outcome }])));
  }

  async function settle() {
    setError(null);
    const lines = [];
    for (const i of items) {
      const a = answers[i.id];
      if (!a?.outcome) {
        setError(`Choose the supplier's answer for ${i.imei ?? i.description}`);
        return;
      }
      if (a.outcome === "REPLACEMENT" && i.isUnit) {
        const parsed = parseIdentifierInput(a.replacement);
        if (parsed.errors.length > 0 || parsed.identifiers.length !== 1) {
          setError(parsed.errors[0] ?? `Scan the replacement IMEI for ${i.imei ?? i.description}`);
          return;
        }
        const unit = parsed.identifiers[0];
        lines.push({ itemId: i.id, outcome: a.outcome, units: [{ imei: unit.imei, serialNumber: unit.serialNumber }] });
      } else {
        lines.push({ itemId: i.id, outcome: a.outcome });
      }
    }
    setBusy("settle");
    try {
      await apiRequest(`/api/supplier-returns/${id}/settle`, {
        body: { lines, creditedCents: anyCredit ? (credited ?? expectedCredit) : null, creditNoteNo: creditNoteNo || null, note: note || null },
      });
      setSettling(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    const reason = window.prompt("Cancel this return? Everything comes back into stock as it was.\nReason (optional):");
    if (reason === null) return;
    setBusy("cancel");
    try {
      await apiRequest(`/api/supplier-returns/${id}/cancel`, { body: { note: reason || null } });
      router.refresh();
    } catch (err) {
      alert(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Link href={`/supplier-return/${id}?print=1`} target="_blank" className={buttonClass("secondary")}>
        Print return note
      </Link>
      {canManage && status === "SENT" ? (
        <>
          <Button variant="ghost" onClick={cancel} loading={busy === "cancel"}>
            Cancel return
          </Button>
          <Button onClick={() => setSettling(true)}>Record supplier&apos;s answer</Button>
        </>
      ) : null}

      <Modal
        open={settling}
        onClose={() => setSettling(false)}
        size="xl"
        title="Supplier's answer"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSettling(false)}>
              Close
            </Button>
            <Button onClick={settle} loading={busy === "settle"}>
              Save
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            Set all:
            {SUPPLIER_RETURN_OUTCOMES.map((o) => (
              <Button key={o} variant="secondary" size="sm" onClick={() => setAll(o)}>
                {SUPPLIER_RETURN_OUTCOME_LABELS[o]}
              </Button>
            ))}
          </div>
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Item</th>
                  <th className="px-3 py-1.5 font-medium">Answer</th>
                  <th className="px-3 py-1.5 font-medium">Replacement IMEI / serial</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((i) => {
                  const a = answers[i.id];
                  return (
                    <tr key={i.id}>
                      <td className="px-3 py-1.5">
                        <div className="font-medium text-slate-900">{i.description}</div>
                        <div className="text-xs text-slate-500">
                          {i.imei ? <span className="font-mono">{i.imei}</span> : `× ${i.quantity}`} · credit {money(i.quantity * i.creditCents)}
                        </div>
                      </td>
                      <td className="px-3 py-1.5">
                        <select
                          className={`${selectClass} w-52 py-1`}
                          value={a?.outcome ?? ""}
                          aria-label={`Answer for ${i.imei ?? i.description}`}
                          onChange={(e) =>
                            setAnswers((all) => ({ ...all, [i.id]: { ...all[i.id], outcome: e.target.value as SupplierReturnOutcomeValue | "" } }))
                          }
                        >
                          <option value="">— choose —</option>
                          {SUPPLIER_RETURN_OUTCOMES.map((o) => (
                            <option key={o} value={o}>
                              {SUPPLIER_RETURN_OUTCOME_LABELS[o]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-1.5">
                        {a?.outcome === "REPLACEMENT" ? (
                          i.isUnit ? (
                            <input
                              className={`${inputClass} w-48 py-1 font-mono`}
                              value={a.replacement}
                              placeholder="Scan new IMEI"
                              spellCheck={false}
                              onChange={(e) => setAnswers((all) => ({ ...all, [i.id]: { ...all[i.id], replacement: e.target.value } }))}
                            />
                          ) : (
                            <span className="text-xs text-slate-500">{i.quantity} back into stock</span>
                          )
                        ) : a?.outcome === "REJECTED" ? (
                          <span className="text-xs text-slate-500">Comes back into stock as before</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Amount credited / refunded" hint={anyCredit ? `Expected ${money(expectedCredit)}` : "Only for lines answered with credit"}>
              <MoneyInput value={anyCredit ? (credited ?? expectedCredit) : 0} onChange={(c) => setCredited(c)} ariaLabel="Amount credited" disabled={!anyCredit} />
            </Field>
            <Field label="Credit note / refund ref." hint="Optional">
              <input className={inputClass} value={creditNoteNo} maxLength={60} onChange={(e) => setCreditNoteNo(e.target.value)} />
            </Field>
            <Field label="Note" hint="Optional">
              <input className={inputClass} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  );
}
