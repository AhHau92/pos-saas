import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReceiptView } from "@/components/receipt/receipt-view";
import { buttonClass } from "@/components/ui/button";
import { getTenantDb } from "@/lib/db/tenant";
import { getReceiptDataByToken } from "@/modules/sales";
import { resolveTenantBySlug } from "@/modules/tenant";
import { SaveReceiptButton } from "./save-receipt-button";

export const metadata: Metadata = { title: "E-receipt", robots: { index: false, follow: false } };

/**
 * Customer's e-receipt (link in the email / WhatsApp message). No login: the 128-bit token in the
 * URL is the key. Phone numbers are masked; nothing here can change data.
 */
export default async function PublicReceiptPage({ params }: { params: Promise<{ shop: string; token: string }> }) {
  const { shop, token } = await params;
  const tenant = await resolveTenantBySlug(shop);
  if (!tenant || tenant.status !== "ACTIVE") notFound();
  const receipt = await getReceiptDataByToken(getTenantDb(tenant.dbName), token);
  if (!receipt) notFound();

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex w-[80mm] items-center justify-between gap-2">
        <span className="text-xs text-slate-500">E-receipt</span>
        <span className="flex gap-2">
          <a href={`/r/${shop}/${token}/pdf`} download className={buttonClass("primary", "sm")}>
            Download PDF
          </a>
          <SaveReceiptButton />
        </span>
      </div>
      <ReceiptView receipt={receipt} maskCustomerPhone note="E-receipt" />
      <p className="no-print mx-auto mt-4 w-[80mm] text-center text-xs text-slate-500">
        Keep this receipt as proof of purchase. “Download PDF” saves an A4 copy you can keep or forward.
      </p>
    </div>
  );
}
