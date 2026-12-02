"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import type { CompanyCustomer } from "@/modules/sales/client";

type Draft = {
  name: string;
  contactName: string;
  uen: string;
  gstRegNo: string;
  address: string;
  country: string;
  phone: string;
  email: string;
  creditTermDays: number;
  hasLimit: boolean;
  creditLimitCents: number;
  notes: string;
};

const fromCustomer = (c: CompanyCustomer | null): Draft => ({
  name: c?.name ?? "",
  contactName: c?.contactName ?? "",
  uen: c?.uen ?? "",
  gstRegNo: c?.gstRegNo ?? "",
  address: c?.address ?? "",
  country: c?.country ?? "",
  phone: c?.phone ?? "",
  email: c?.email ?? "",
  creditTermDays: c?.creditTermDays ?? 30,
  hasLimit: c?.creditLimitCents !== null && c?.creditLimitCents !== undefined,
  creditLimitCents: c?.creditLimitCents ?? 0,
  notes: c?.notes ?? "",
});

/** Add / edit a company customer (the details printed on its tax invoices). */
export function CompanyCustomerDialog({
  open,
  customer,
  onClose,
  onSaved,
}: {
  open: boolean;
  customer: CompanyCustomer | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => fromCustomer(customer));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      name: draft.name,
      contactName: draft.contactName || null,
      uen: draft.uen || null,
      gstRegNo: draft.gstRegNo || null,
      address: draft.address || null,
      country: draft.country || null,
      phone: draft.phone || null,
      email: draft.email || null,
      creditTermDays: draft.creditTermDays,
      creditLimitCents: draft.hasLimit ? draft.creditLimitCents : null,
      notes: draft.notes || null,
    };
    try {
      const result = customer
        ? await apiRequest<{ id: string }>(`/api/company-customers/${customer.id}`, { method: "PUT", body })
        : await apiRequest<{ id: string }>("/api/company-customers", { body });
      onSaved(result.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={customer ? `Edit ${customer.name}` : "New company customer"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!draft.name.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error ? <Alert>{error}</Alert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Company name" className="sm:col-span-2">
            <input className={inputClass} value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. ABC Mobile Trading Pte Ltd" />
          </Field>
          <Field label="UEN" hint="Business registration no.">
            <input className={inputClass} value={draft.uen} maxLength={30} onChange={(e) => set({ uen: e.target.value })} />
          </Field>
          <Field label="GST reg. no." hint="If they are GST-registered">
            <input className={inputClass} value={draft.gstRegNo} maxLength={30} onChange={(e) => set({ gstRegNo: e.target.value })} />
          </Field>
          <Field label="Billing address" className="sm:col-span-2">
            <textarea className={inputClass} rows={2} value={draft.address} maxLength={400} onChange={(e) => set({ address: e.target.value })} />
          </Field>
          <Field label="Country" hint="Only for overseas customers (exports)">
            <input className={inputClass} value={draft.country} maxLength={60} onChange={(e) => set({ country: e.target.value })} placeholder="e.g. Malaysia" />
          </Field>
          <Field label="Contact person">
            <input className={inputClass} value={draft.contactName} maxLength={80} onChange={(e) => set({ contactName: e.target.value })} />
          </Field>
          <Field label="Phone">
            <input className={inputClass} value={draft.phone} maxLength={30} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label="Email">
            <input className={inputClass} value={draft.email} maxLength={120} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label="Credit terms (days to pay)" hint="0 = pay on delivery">
            <input
              type="number"
              min={0}
              max={365}
              className={`${inputClass} w-28`}
              value={draft.creditTermDays}
              onChange={(e) => set({ creditTermDays: Math.min(365, Math.max(0, Math.floor(Number(e.target.value) || 0))) })}
            />
          </Field>
          <div>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 accent-indigo-600" checked={draft.hasLimit} onChange={(e) => set({ hasLimit: e.target.checked })} />
              Credit limit
            </label>
            {draft.hasLimit ? (
              <MoneyInput value={draft.creditLimitCents} onChange={(c) => set({ creditLimitCents: c })} ariaLabel="Credit limit" />
            ) : (
              <p className="text-xs text-slate-500">No limit</p>
            )}
          </div>
          <Field label="Notes" className="sm:col-span-2">
            <input className={inputClass} value={draft.notes} maxLength={500} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
        <p className="text-xs text-slate-500">Over the credit limit, staff get a warning when they put more on account (it is not blocked).</p>
      </div>
    </Modal>
  );
}
