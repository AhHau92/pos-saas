"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { checkboxClass, Field, inputClass } from "@/components/ui/form";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";

type Profile = {
  name: string;
  registrationNo: string | null;
  taxRegistrationNo: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  taxName: string;
  taxRateBps: number;
  taxInclusive: boolean;
  receiptFooter: string | null;
  receiptListOutlets: boolean;
  invoicePaymentInfo: string | null;
  phoneCountryCode: string;
  tradeInRequireSellerId: boolean;
  tradeInRequirePoliceCheck: boolean;
  cashRequireOpenDrawer: boolean;
  cashBlindClose: boolean;
  repairWarrantyDays: number;
  repairTerms: string | null;
  warrantyNewDays: number;
  warrantyUsedDays: number;
  warrantyRefurbishedDays: number;
  warrantyAccessoryDays: number;
};

const SALE_WARRANTY_FIELDS = [
  { key: "warrantyNew", label: "New", hint: "e.g. 365 (manufacturer warranty)" },
  { key: "warrantyUsed", label: "Used", hint: "e.g. 30" },
  { key: "warrantyRefurbished", label: "Refurbished", hint: "e.g. 90" },
  { key: "warrantyAccessory", label: "Accessories", hint: "0 = none" },
] as const;

export function ProfileForm({ profile, defaultRepairTerms }: { profile: Profile; defaultRepairTerms: string }) {
  const router = useRouter();
  const [form, setForm] = useState({
    ...profile,
    registrationNo: profile.registrationNo ?? "",
    taxRegistrationNo: profile.taxRegistrationNo ?? "",
    address: profile.address ?? "",
    phone: profile.phone ?? "",
    email: profile.email ?? "",
    receiptFooter: profile.receiptFooter ?? "",
    invoicePaymentInfo: profile.invoicePaymentInfo ?? "",
    repairTerms: profile.repairTerms ?? "",
    repairWarranty: String(profile.repairWarrantyDays),
    warrantyNew: String(profile.warrantyNewDays),
    warrantyUsed: String(profile.warrantyUsedDays),
    warrantyRefurbished: String(profile.warrantyRefurbishedDays),
    warrantyAccessory: String(profile.warrantyAccessoryDays),
    taxRate: (profile.taxRateBps / 100).toString(),
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "green" | "red"; text: string } | null>(null);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const rate = Number(form.taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 50) {
      setMessage({ tone: "red", text: "Tax rate must be between 0 and 50" });
      return;
    }
    const warranty = Number(form.repairWarranty || "0");
    if (!Number.isInteger(warranty) || warranty < 0 || warranty > 3650) {
      setMessage({ tone: "red", text: "Repair warranty: enter whole days (0 = no warranty)" });
      return;
    }
    const saleWarranty = SALE_WARRANTY_FIELDS.map((f) => Number(form[f.key] || "0"));
    if (saleWarranty.some((d) => !Number.isInteger(d) || d < 0 || d > 3650)) {
      setMessage({ tone: "red", text: "Warranty: enter whole days (0 = no warranty)" });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await apiRequest("/api/settings/profile", {
        method: "PUT",
        body: {
          name: form.name,
          registrationNo: form.registrationNo || null,
          taxRegistrationNo: form.taxRegistrationNo || null,
          address: form.address || null,
          phone: form.phone || null,
          email: form.email || null,
          currency: form.currency,
          taxName: form.taxName,
          taxRateBps: Math.round(rate * 100),
          taxInclusive: form.taxInclusive,
          receiptFooter: form.receiptFooter || null,
          receiptListOutlets: form.receiptListOutlets,
          invoicePaymentInfo: form.invoicePaymentInfo || null,
          phoneCountryCode: form.phoneCountryCode,
          tradeInRequireSellerId: form.tradeInRequireSellerId,
          tradeInRequirePoliceCheck: form.tradeInRequirePoliceCheck,
          cashRequireOpenDrawer: form.cashRequireOpenDrawer,
          cashBlindClose: form.cashBlindClose,
          repairWarrantyDays: warranty,
          repairTerms: form.repairTerms.trim() || null,
          warrantyNewDays: saleWarranty[0],
          warrantyUsedDays: saleWarranty[1],
          warrantyRefurbishedDays: saleWarranty[2],
          warrantyAccessoryDays: saleWarranty[3],
        },
      });
      setMessage({ tone: "green", text: "Saved" });
      router.refresh();
    } catch (err) {
      setMessage({ tone: "red", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="max-w-3xl space-y-6">
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      <Card>
        <CardHeader
          title="Business"
          description="Brand name shown on receipts. The UEN / GST no. here are used by outlets without their own company (Settings → Companies)."
        />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-2">
          <Field label="Business name" className="md:col-span-2">
            <input className={inputClass} value={form.name} onChange={(e) => set({ name: e.target.value })} required />
          </Field>
          <Field label="Company registration no. (UEN)">
            <input className={inputClass} value={form.registrationNo} onChange={(e) => set({ registrationNo: e.target.value })} />
          </Field>
          <Field label="GST / tax registration no.">
            <input className={inputClass} value={form.taxRegistrationNo} onChange={(e) => set({ taxRegistrationNo: e.target.value })} />
          </Field>
          <Field label="Phone">
            <input className={inputClass} value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label="Email" hint="Customers' replies to e-receipts go here">
            <input type="email" className={inputClass} value={form.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label="Address" className="md:col-span-2">
            <textarea className={inputClass} rows={2} value={form.address} onChange={(e) => set({ address: e.target.value })} />
          </Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Currency & tax" description="Applied to new sales. Existing sales keep the rate they were made with." />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <Field label="Currency">
            <input className={inputClass} value={form.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} maxLength={3} />
          </Field>
          <Field label="Tax name">
            <input className={inputClass} value={form.taxName} onChange={(e) => set({ taxName: e.target.value })} />
          </Field>
          <Field label="Tax rate (%)">
            <input className={inputClass} inputMode="decimal" value={form.taxRate} onChange={(e) => set({ taxRate: e.target.value })} />
          </Field>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" className={checkboxClass} checked={form.taxInclusive} onChange={(e) => set({ taxInclusive: e.target.checked })} />
            Prices include tax
          </label>
        </div>
      </Card>
      <Card>
        <CardHeader title="Receipt" description="Applied to new sales. Receipts already issued keep the details they were printed with." />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <Field label="Receipt footer" hint="e.g. warranty terms, return policy" className="md:col-span-3">
            <textarea className={inputClass} rows={4} value={form.receiptFooter} onChange={(e) => set({ receiptFooter: e.target.value })} />
          </Field>
          <label className="flex items-start gap-2 text-sm md:col-span-3">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-0.5`}
              checked={form.receiptListOutlets}
              onChange={(e) => set({ receiptListOutlets: e.target.checked })}
            />
            <span>
              List all our outlets on receipts
              <span className="block text-xs text-slate-500">
                Name, address and phone of every active outlet at the bottom of the printed receipt, the e-receipt and the PDF (only
                when there are 2 or more outlets).
              </span>
            </span>
          </label>
          <Field label="How to pay (company invoices)" hint="Printed on tax invoices and statements, e.g. bank account, PayNow UEN" className="md:col-span-3">
            <textarea
              className={inputClass}
              rows={3}
              value={form.invoicePaymentInfo}
              onChange={(e) => set({ invoicePaymentInfo: e.target.value })}
              placeholder={"DBS Current 123-456789-0\nPayNow UEN 201912345K"}
            />
          </Field>
          <Field label="Phone country code" hint="Added to local numbers for WhatsApp, e.g. 65">
            <input
              className={inputClass}
              inputMode="numeric"
              value={form.phoneCountryCode}
              onChange={(e) => set({ phoneCountryCode: e.target.value.replace(/[^\d]/g, "").slice(0, 4) })}
            />
          </Field>
        </div>
      </Card>
      <Card>
        <CardHeader title="Trade-ins" description="Rules for buying used devices from customers. Singapore secondhand dealers: keep both on." />
        <div className="space-y-2 px-5 py-4 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-0.5`}
              checked={form.tradeInRequireSellerId}
              onChange={(e) => set({ tradeInRequireSellerId: e.target.checked })}
            />
            <span>
              Seller&apos;s ID number and address are required
              <span className="block text-xs text-slate-500">Secondhand Goods Dealers Rules: record name, NRIC / FIN / passport no. and address.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-0.5`}
              checked={form.tradeInRequirePoliceCheck}
              onChange={(e) => set({ tradeInRequirePoliceCheck: e.target.checked })}
            />
            <span>
              Staff must confirm the device was screened on the Police system
              <span className="block text-xs text-slate-500">Do not buy when the result is “RECORD FOUND”.</span>
            </span>
          </label>
        </div>
      </Card>
      <Card>
        <CardHeader title="Cash drawer" description="Each outlet counts its cash when the drawer opens and closes." />
        <div className="space-y-2 px-5 py-4 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-0.5`}
              checked={form.cashRequireOpenDrawer}
              onChange={(e) => set({ cashRequireOpenDrawer: e.target.checked })}
            />
            <span>
              Open the drawer before selling
              <span className="block text-xs text-slate-500">
                The POS works only after the opening cash is counted. Cash refunds and cash buy-backs also need an open drawer.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-0.5`}
              checked={form.cashBlindClose}
              onChange={(e) => set({ cashBlindClose: e.target.checked })}
            />
            <span>
              Blind count when closing
              <span className="block text-xs text-slate-500">
                Cashiers count the cash first and see the difference after closing. Owners and managers always see the expected cash.
              </span>
            </span>
          </label>
        </div>
      </Card>
      <Card>
        <CardHeader
          title="Warranty on what you sell"
          description="Days of warranty by condition, printed on the receipt and checked when a customer comes back. A product can have its own (Products → edit)."
        />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          {SALE_WARRANTY_FIELDS.map((f) => (
            <Field key={f.key} label={`${f.label} (days)`} hint={f.hint}>
              <input type="number" min={0} max={3650} className={inputClass} value={form[f.key]} onChange={(e) => set({ [f.key]: e.target.value })} />
            </Field>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader title="Repairs" description="Printed on the repair ticket the customer signs when leaving a device." />
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <Field label="Warranty (days)" hint="Default for new repair jobs · 0 = none">
            <input
              type="number"
              min={0}
              max={3650}
              className={inputClass}
              value={form.repairWarranty}
              onChange={(e) => set({ repairWarranty: e.target.value })}
            />
          </Field>
          <Field label="Repair terms" hint="One line each. Leave empty to use the standard wording." className="md:col-span-4">
            <textarea
              className={inputClass}
              rows={5}
              value={form.repairTerms}
              onChange={(e) => set({ repairTerms: e.target.value })}
              placeholder={defaultRepairTerms}
              maxLength={2000}
            />
          </Field>
        </div>
      </Card>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
