"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { REPAIR_TRANSITIONS, type RepairStatusValue } from "@/modules/sales/client";

type Target = "QUOTED" | "IN_PROGRESS" | "WAITING_PARTS" | "SENT_OUT" | "READY";
type Dialog = { kind: "status"; to: Target } | { kind: "note" } | { kind: "handBack" } | { kind: "cancel" } | { kind: "edit" } | null;

export type RepairEditable = {
  device: string;
  identifier: string | null;
  problem: string;
  accessories: string | null;
  estimateCents: number | null;
  /** YYYY-MM-DD */
  expectedAt: string;
  warrantyDays: number | null;
  notes: string | null;
};

function statusLabel(from: RepairStatusValue, to: Target): string {
  if (to === "IN_PROGRESS") {
    if (from === "QUOTED") return "Customer approved";
    if (from === "WAITING_PARTS") return "Parts arrived";
    if (from === "SENT_OUT") return "Back — continue repair";
    if (from === "READY") return "Reopen";
    return "Start repair";
  }
  if (to === "QUOTED") return from === "IN_PROGRESS" ? "New quote (needs approval)" : "Give quote";
  if (to === "WAITING_PARTS") return "Waiting for parts";
  if (to === "SENT_OUT") return "Send to outside repairer";
  return from === "SENT_OUT" ? "Back — ready for pickup" : "Ready for pickup";
}

export function RepairActions({
  jobId,
  status,
  currency,
  payCents,
  hasLines,
  vendorName,
  here,
  canCancel,
  whatsapp,
  editable,
}: {
  jobId: string;
  status: RepairStatusValue;
  currency: string;
  /** What the customer pays now (0 = nothing to pay) */
  payCents: number;
  hasLines: boolean;
  vendorName: string | null;
  /** The job is at the user's current outlet (collect / hand back there) */
  here: boolean;
  canCancel: boolean;
  /** WhatsApp click-to-chat links with the message filled in */
  whatsapp: { quote: string | null; ready: string | null };
  editable: RepairEditable;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [note, setNote] = useState("");
  const [vendor, setVendor] = useState(vendorName ?? "");
  const [vendorCost, setVendorCost] = useState(0);
  const [outcome, setOutcome] = useState<"REPAIRED" | "NOT_REPAIRED">("REPAIRED");
  const [expectedAt, setExpectedAt] = useState("");
  const [edit, setEdit] = useState(editable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = status !== "COLLECTED" && status !== "CANCELLED";
  const targets = (REPAIR_TRANSITIONS[status] as readonly RepairStatusValue[]).filter((t): t is Target => t !== "COLLECTED" && t !== "CANCELLED");

  function open(next: Dialog) {
    setDialog(next);
    setError(null);
    setNote("");
    setVendorCost(0);
    setOutcome("REPAIRED");
    setExpectedAt("");
    setEdit(editable);
  }

  async function run(path: string, body: unknown, method: "POST" | "PUT" = "POST") {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/repairs/${jobId}${path}`, { method, body });
      setDialog(null);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const to = dialog?.kind === "status" ? dialog.to : null;
  const comingBack = status === "SENT_OUT" && (to === "IN_PROGRESS" || to === "READY");

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {status === "READY" && here && payCents > 0 ? (
          <Link href={`/pos?repair=${jobId}`} className={buttonClass("primary")}>
            <Icon name="pos" className="h-4 w-4" /> Collect at POS · {money(payCents)}
          </Link>
        ) : null}
        {status === "READY" && here && payCents === 0 ? (
          <Button onClick={() => open({ kind: "handBack" })}>
            <Icon name="check" className="h-4 w-4" /> Hand back (no charge)
          </Button>
        ) : null}
        {targets.map((t) => (
          <Button
            key={t}
            variant={t === "READY" || (t === "IN_PROGRESS" && status === "QUOTED") ? "primary" : "secondary"}
            onClick={() => {
              open({ kind: "status", to: t });
              setVendor(vendorName ?? "");
            }}
            disabled={t === "QUOTED" && !hasLines}
          >
            {statusLabel(status, t)}
          </Button>
        ))}
        {whatsapp.quote && status === "QUOTED" ? (
          <a href={whatsapp.quote} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
            <Icon name="chat" className="h-4 w-4" /> WhatsApp quote
          </a>
        ) : null}
        {whatsapp.ready && status === "READY" ? (
          <a href={whatsapp.ready} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
            <Icon name="chat" className="h-4 w-4" /> WhatsApp: ready
          </a>
        ) : null}
        <Button variant="secondary" onClick={() => open({ kind: "note" })}>
          <Icon name="plus" className="h-4 w-4" /> Note
        </Button>
        {active ? (
          <Button variant="secondary" onClick={() => open({ kind: "edit" })}>
            Edit details
          </Button>
        ) : null}
        <Link href={`/repair-ticket/${jobId}?print=1`} target="_blank" className={buttonClass("secondary")}>
          <Icon name="printer" className="h-4 w-4" /> Ticket
        </Link>
        {active && canCancel ? (
          <Button variant="danger" onClick={() => open({ kind: "cancel" })}>
            Cancel repair
          </Button>
        ) : null}
      </div>
      {status === "RECEIVED" && !hasLines ? (
        <p className="mt-2 text-xs text-slate-500">Add the labour and parts below to give the customer a quote.</p>
      ) : null}

      <Modal
        open={dialog?.kind === "status"}
        title={to ? statusLabel(status, to) : ""}
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button
              loading={busy}
              onClick={() =>
                run("/status", {
                  to,
                  note: note.trim() || null,
                  vendorName: to === "SENT_OUT" ? vendor.trim() : null,
                  vendorCostCents: comingBack ? vendorCost : null,
                  outcome: to === "READY" ? outcome : null,
                  expectedAt: expectedAt || null,
                })
              }
            >
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          {to === "QUOTED" ? (
            <p className="text-sm text-slate-600">
              Quote: <strong>{money(payCents)}</strong> (the charges below). After saving, send it with “WhatsApp quote” and mark “Customer approved” when they agree.
            </p>
          ) : null}
          {to === "SENT_OUT" ? (
            <Field label="Outside repairer">
              <input className={inputClass} value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={120} placeholder="e.g. ABC Phone Repair (Sim Lim)" autoFocus />
            </Field>
          ) : null}
          {comingBack ? (
            <Field label={`What ${vendorName ?? "the repairer"} charged us`} hint="Our cost — counted in the repair profit. 0 if not known yet.">
              <MoneyInput value={vendorCost} onChange={setVendorCost} ariaLabel="Repairer cost" />
            </Field>
          ) : null}
          {to === "READY" ? (
            <div>
              <div className="mb-1 text-xs font-medium text-slate-700">Result</div>
              <div className="flex gap-2 text-sm">
                {(
                  [
                    ["REPAIRED", "Repaired"],
                    ["NOT_REPAIRED", "Could not repair"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOutcome(value)}
                    className={`rounded-full border px-3 py-1 ${outcome === value ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {outcome === "NOT_REPAIRED" ? (
                <p className="mt-2 text-xs text-slate-500">Change the charges first if the customer pays only an inspection fee (or nothing).</p>
              ) : null}
            </div>
          ) : null}
          {to === "WAITING_PARTS" || to === "SENT_OUT" || (to === "IN_PROGRESS" && status !== "READY") ? (
            <Field label="Expected ready (optional)">
              <input type="date" className={inputClass} value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Note (optional)">
            <input
              className={inputClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder={to === "WAITING_PARTS" ? "e.g. Screen ordered from supplier, 3 days" : ""}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog?.kind === "note"}
        title="Add a note"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button loading={busy} onClick={() => run("/notes", { note: note.trim() })}>
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <Field label="Note">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Customer called, collecting Saturday" autoFocus />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog?.kind === "handBack"}
        title="Hand back without charge"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button loading={busy} onClick={() => run("/hand-back", { note: note.trim() || null })}>
              Device handed back
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">There is nothing to pay. Check the customer&apos;s ticket, give back the device and its accessories.</p>
          <Field label="Note (optional)">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog?.kind === "cancel"}
        title="Cancel repair"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Keep repair
            </Button>
            <Button variant="danger" loading={busy} onClick={() => run("/cancel", { reason: note.trim() })}>
              Cancel repair
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-sm text-slate-600">
            The customer takes the device back and pays nothing. Parts from stock that are still on the job stay used — remove the ones that were not used first.
          </p>
          <Field label="Reason">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Customer decided not to repair" autoFocus />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog?.kind === "edit"}
        title="Edit repair details"
        size="lg"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Close
            </Button>
            <Button
              loading={busy}
              onClick={() =>
                run(
                  "",
                  {
                    device: edit.device.trim(),
                    identifier: edit.identifier?.trim() || null,
                    problem: edit.problem.trim(),
                    accessories: edit.accessories?.trim() || null,
                    estimateCents: edit.estimateCents || null,
                    expectedAt: edit.expectedAt || null,
                    warrantyDays: edit.warrantyDays ?? 0,
                    notes: edit.notes?.trim() || null,
                  },
                  "PUT",
                )
              }
            >
              Save
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {error ? (
            <div className="sm:col-span-2">
              <Alert>{error}</Alert>
            </div>
          ) : null}
          <Field label="Device">
            <input className={inputClass} value={edit.device} onChange={(e) => setEdit({ ...edit, device: e.target.value })} maxLength={120} />
          </Field>
          <Field label="IMEI / serial">
            <input className={`${inputClass} font-mono`} value={edit.identifier ?? ""} onChange={(e) => setEdit({ ...edit, identifier: e.target.value })} maxLength={40} />
          </Field>
          <Field label="Problem" className="sm:col-span-2">
            <textarea className={inputClass} rows={3} value={edit.problem} onChange={(e) => setEdit({ ...edit, problem: e.target.value })} maxLength={1000} />
          </Field>
          <Field label="Accessories">
            <input className={inputClass} value={edit.accessories ?? ""} onChange={(e) => setEdit({ ...edit, accessories: e.target.value })} maxLength={200} />
          </Field>
          <Field label="Estimate">
            <MoneyInput value={edit.estimateCents ?? 0} onChange={(c) => setEdit({ ...edit, estimateCents: c })} ariaLabel="Estimate" />
          </Field>
          <Field label="Expected ready">
            <input type="date" className={inputClass} value={edit.expectedAt} onChange={(e) => setEdit({ ...edit, expectedAt: e.target.value })} />
          </Field>
          <Field label="Warranty (days)" hint="0 = none">
            <input
              type="number"
              min={0}
              max={3650}
              className={inputClass}
              value={edit.warrantyDays ?? 0}
              onChange={(e) => setEdit({ ...edit, warrantyDays: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
            />
          </Field>
          <Field label="Notes (staff only)" className="sm:col-span-2">
            <input className={inputClass} value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} maxLength={1000} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
