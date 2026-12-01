"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";

type Customer = { id: string; name: string; phone: string | null; email: string | null; notes: string | null };

/** "New customer" (no customer) or "Edit" (with customer). */
export function CustomerFormButton({ customer }: { customer?: Customer }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", email: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function start() {
    setForm({
      name: customer?.name ?? "",
      phone: customer?.phone ?? "",
      email: customer?.email ?? "",
      notes: customer?.notes ?? "",
    });
    setError(null);
    setOpen(true);
  }

  async function save() {
    if (!form.name.trim()) return setError("Enter the customer's name");
    setBusy(true);
    setError(null);
    try {
      const body = { name: form.name.trim(), phone: form.phone.trim() || null, email: form.email.trim() || null, notes: form.notes.trim() || null };
      if (customer) {
        await apiRequest(`/api/customers/${customer.id}`, { method: "PUT", body });
        setOpen(false);
        router.refresh();
      } else {
        const created = await apiRequest<{ id: string }>("/api/customers", { body });
        router.push(`/customers/${created.id}`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={customer ? "secondary" : "primary"} onClick={start}>
        <Icon name={customer ? "settings" : "plus"} className="h-4 w-4" /> {customer ? "Edit" : "New customer"}
      </Button>
      <Modal
        open={open}
        title={customer ? "Edit customer" : "New customer"}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy}>
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Alert>{error}</Alert> : null}
          <Field label="Name">
            <input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} />
          </Field>
          <Field label="Phone" hint="Used to find the customer at the POS. Must be unique.">
            <input className={inputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={30} />
          </Field>
          <Field label="Email (optional)" hint="For e-receipts only (PDPA: ask before sending promotions).">
            <input type="email" className={inputClass} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Notes (optional)">
            <textarea className={inputClass} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} />
          </Field>
        </div>
      </Modal>
    </>
  );
}
