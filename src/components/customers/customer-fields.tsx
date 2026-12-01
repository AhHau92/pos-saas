"use client";

import { useEffect, useState } from "react";
import { Field, inputClass } from "@/components/ui/form";
import { Badge } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/client-api";
import type { CustomerDTO } from "@/modules/sales/client";

export type CustomerValue = { id: string | null; name: string; phone: string };

/** Phone + name with "existing customer" suggestions (click to use). */
export function CustomerFields({ value, onChange }: { value: CustomerValue; onChange: (next: CustomerValue) => void }) {
  const [matches, setMatches] = useState<CustomerDTO[]>([]);

  useEffect(() => {
    const q = value.phone.replace(/\D/g, "").length >= 4 ? value.phone : value.name.trim().length >= 3 ? value.name : "";
    if (!q || value.id) {
      setMatches([]);
      return;
    }
    const t = setTimeout(() => {
      apiRequest<CustomerDTO[]>(`/api/customers?q=${encodeURIComponent(q)}`)
        .then((rows) => setMatches(rows.slice(0, 5)))
        .catch(() => setMatches([]));
    }, 250);
    return () => clearTimeout(t);
  }, [value.phone, value.name, value.id]);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Phone">
        <input
          className={inputClass}
          value={value.phone}
          onChange={(e) => onChange({ id: null, name: value.name, phone: e.target.value })}
          placeholder="9123 4567"
          inputMode="tel"
        />
      </Field>
      <Field label="Name">
        <input className={inputClass} value={value.name} onChange={(e) => onChange({ id: null, name: e.target.value, phone: value.phone })} />
      </Field>
      {value.id ? (
        <div className="sm:col-span-2">
          <Badge tone="green">Existing customer</Badge>
        </div>
      ) : matches.length > 0 ? (
        <div className="sm:col-span-2">
          <div className="mb-1 text-xs text-slate-500">Existing customers — click to use:</div>
          <div className="flex flex-wrap gap-2">
            {matches.map((c) => (
              <button
                key={c.id}
                type="button"
                className="rounded-full border border-slate-200 px-3 py-1 text-sm hover:bg-slate-50"
                onClick={() => {
                  onChange({ id: c.id, name: c.name, phone: c.phone ?? "" });
                  setMatches([]);
                }}
              >
                {c.name} {c.phone ? <span className="text-slate-500">· {c.phone}</span> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
