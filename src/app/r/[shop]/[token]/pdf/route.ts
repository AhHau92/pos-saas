import { getTenantDb } from "@/lib/db/tenant";
import { PDF_CONTENT_TYPE } from "@/lib/pdf";
import { getReceiptDataByToken, receiptPdf, receiptPdfFileName } from "@/modules/sales";
import { resolveTenantBySlug } from "@/modules/tenant";

/**
 * Customer's e-receipt as an A4 PDF ("Download PDF" on /r/<shop>/<token>). No login: the token is the key.
 * Read-only; the phone number is masked like on the e-receipt page.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ shop: string; token: string }> }) {
  const { shop, token } = await params;
  const notFound = () => new Response("Receipt not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  const tenant = await resolveTenantBySlug(shop);
  if (!tenant || tenant.status !== "ACTIVE") return notFound();
  const receipt = await getReceiptDataByToken(getTenantDb(tenant.dbName), token);
  if (!receipt) return notFound();
  return new Response(receiptPdf(receipt, { maskCustomerPhone: true }), {
    headers: {
      "Content-Type": PDF_CONTENT_TYPE,
      "Content-Disposition": `inline; filename="${receiptPdfFileName(receipt)}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
