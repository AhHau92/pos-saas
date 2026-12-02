"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiRequest, errorMessage } from "@/lib/client-api";

export function VoidPaymentButton({ paymentId, blockedReason }: { paymentId: string; blockedReason: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="danger"
      loading={busy}
      onClick={async () => {
        if (blockedReason) return window.alert(blockedReason);
        const reason = window.prompt("Void this payment? The invoices will owe it again.\nWhy:");
        if (!reason?.trim()) return;
        setBusy(true);
        try {
          await apiRequest(`/api/customer-payments/${paymentId}/void`, { body: { reason } });
          router.refresh();
        } catch (err) {
          window.alert(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      Void
    </Button>
  );
}
