"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import type { IntercompanyStatus } from "@/modules/transfers/client";

/** Transfer between two companies: issue (or void) the invoice from the sending company to the receiving one. */
export function IntercompanyPanel({
  transferId,
  status,
  canManage,
  currency,
}: {
  transferId: string;
  status: IntercompanyStatus;
  canManage: boolean;
  currency: string;
}) {
  const router = useRouter();
  const [addGst, setAddGst] = useState(status.lastAddGst);
  const [busy, setBusy] = useState(false);
  const money = (c: number) => formatMoney(c, currency);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      router.refresh();
    } catch (err) {
      window.alert(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Inter-company invoice"
        description={`${status.seller} → ${status.buyer} · at cost, for what actually arrived`}
      />
      <div className="space-y-3 px-5 py-4 text-sm">
        {status.invoices.length > 0 ? (
          <ul className="space-y-1">
            {status.invoices.map((i) => (
              <li key={i.id} className={`flex items-center justify-between gap-3 ${i.voided ? "text-slate-400 line-through" : ""}`}>
                <a href={`/intercompany-invoice/${i.id}?print=1`} target="_blank" rel="noreferrer" className="font-medium text-indigo-600 hover:underline">
                  {i.number}
                </a>
                <span className="flex items-center gap-2">
                  {i.addGst ? <Badge>with GST</Badge> : <Badge tone="gray">no GST</Badge>}
                  <span className="tabular-nums">{money(i.totalCents)}</span>
                  {!i.voided && canManage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy}
                      onClick={() => {
                        const reason = window.prompt("Void this invoice (e.g. GST chosen wrongly)? You can issue it again.\nWhy:");
                        if (reason?.trim()) void run(() => apiRequest(`/api/intercompany-invoices/${i.id}/void`, { body: { reason } }));
                      }}
                    >
                      Void
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {status.canIssue && canManage ? (
          <div className="flex flex-wrap items-center gap-4">
            <label className={`flex items-center gap-2 ${status.sellerGstRegistered ? "" : "text-slate-400"}`}>
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                checked={addGst && status.sellerGstRegistered}
                disabled={!status.sellerGstRegistered}
                onChange={(e) => setAddGst(e.target.checked)}
              />
              Add GST {status.sellerGstRegistered ? "" : `(${status.seller} is not GST-registered)`}
            </label>
            <Button onClick={() => run(() => apiRequest(`/api/transfers/${transferId}/intercompany`, { body: { addGst: addGst && status.sellerGstRegistered } }))} loading={busy}>
              Issue inter-company invoice
            </Button>
          </div>
        ) : status.waiting ? (
          <p className="text-slate-500">It can be issued {status.waiting}.</p>
        ) : null}
      </div>
    </Card>
  );
}
