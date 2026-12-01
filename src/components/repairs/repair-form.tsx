"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFields, type CustomerValue } from "@/components/customers/customer-fields";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import {
  REPAIR_CONDITION_CHECKS,
  REPAIR_CONDITION_VALUE_LABELS,
  REPAIR_CONDITION_VALUES,
  type RepairCondition,
  type RepairConditionValue,
} from "@/modules/sales/client";

const ACCESSORY_CHIPS = ["SIM tray", "SIM card", "Memory card", "Case", "Charger", "Cable", "Box"];

/** Take in a customer's device for repair. */
export function RepairForm() {
  const router = useRouter();
  const [customer, setCustomer] = useState<CustomerValue>({ id: null, name: "", phone: "" });
  const [device, setDevice] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [problem, setProblem] = useState("");
  const [condition, setCondition] = useState<RepairCondition>({});
  const [accessories, setAccessories] = useState("");
  const [estimateCents, setEstimateCents] = useState(0);
  const [expectedAt, setExpectedAt] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAccessory(item: string) {
    const list = accessories
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const next = list.includes(item) ? list.filter((s) => s !== item) : [...list, item];
    setAccessories(next.join(", "));
  }

  async function save() {
    setError(null);
    if (!customer.phone.trim() || !customer.name.trim()) return setError("Enter the customer's phone number and name");
    if (!device.trim()) return setError("Enter the device, e.g. iPhone 13 Pro 256GB Graphite");
    if (!problem.trim()) return setError("Describe the problem");
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string }>("/api/repairs", {
        body: {
          customer: customer.id ? { id: customer.id } : { name: customer.name.trim(), phone: customer.phone.trim() },
          device: device.trim(),
          identifier: identifier.trim() || null,
          problem: problem.trim(),
          condition,
          accessories: accessories.trim() || null,
          estimateCents: estimateCents > 0 ? estimateCents : null,
          expectedAt: expectedAt || null,
          notes: notes.trim() || null,
        },
      });
      router.push(`/repairs/${result.id}?created=1`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const chosen = accessories
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}

      <Card>
        <CardHeader title="Customer" description="We send the quote and the 'ready' message to this number" />
        <div className="px-5 py-4">
          <CustomerFields value={customer} onChange={setCustomer} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Device and problem" />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Device">
            <input className={inputClass} value={device} onChange={(e) => setDevice(e.target.value)} placeholder="iPhone 13 Pro 256GB Graphite" maxLength={120} />
          </Field>
          <Field label="IMEI / serial (optional)" hint="If we sold this phone, the job shows the sale (warranty)">
            <input className={`${inputClass} font-mono`} value={identifier} onChange={(e) => setIdentifier(e.target.value)} maxLength={40} />
          </Field>
          <Field label="Problem (what the customer says)" className="sm:col-span-2">
            <textarea
              className={inputClass}
              rows={3}
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
              placeholder="e.g. Screen cracked after a drop, touch not working at the bottom"
              maxLength={1000}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Condition when received" description="Check with the customer and print it on the ticket — protects you from “it was fine before”." />
        <div className="grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-2">
          {REPAIR_CONDITION_CHECKS.map((check) => (
            <label key={check.key} className="flex items-center justify-between gap-3 text-sm">
              <span>{check.label}</span>
              <select
                className={`${selectClass} w-36`}
                value={condition[check.key] ?? ""}
                onChange={(e) => {
                  const v = e.target.value as RepairConditionValue | "";
                  setCondition((c) => {
                    const next = { ...c };
                    if (v) next[check.key] = v;
                    else delete next[check.key];
                    return next;
                  });
                }}
              >
                <option value="">—</option>
                {REPAIR_CONDITION_VALUES.map((v) => (
                  <option key={v} value={v}>
                    {REPAIR_CONDITION_VALUE_LABELS[v]}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <div className="pt-2 sm:col-span-2">
            <Field label="Accessories left with the device">
              <input className={inputClass} value={accessories} onChange={(e) => setAccessories(e.target.value)} maxLength={200} placeholder="None" />
            </Field>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ACCESSORY_CHIPS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleAccessory(item)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${chosen.includes(item) ? "border-indigo-200 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Estimate" description="Optional. The final quote is built from the labour and parts you add to the job." />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-3">
          <Field label="Estimate (incl. GST)">
            <MoneyInput value={estimateCents} onChange={setEstimateCents} ariaLabel="Estimate" />
          </Field>
          <Field label="Expected ready">
            <input type="date" className={inputClass} value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
          </Field>
          <Field label="Notes (staff only)">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </Field>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} loading={busy}>
          <Icon name="check" className="h-4 w-4" /> Save and print ticket
        </Button>
      </div>
    </div>
  );
}
