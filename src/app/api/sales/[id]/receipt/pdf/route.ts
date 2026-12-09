import { tenantRoute } from "@/lib/api/handler";
import { PDF_CONTENT_TYPE } from "@/lib/pdf";
import { getReceiptPdf } from "@/modules/sales";

/** GET → the receipt as an A4 PDF (sale page "PDF"); staff of the sale's outlet */
export const GET = tenantRoute<{ id: string }>(async ({ ctx, params }) => {
  const { bytes, fileName } = await getReceiptPdf(ctx, params.id);
  return new Response(bytes, {
    headers: {
      "Content-Type": PDF_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
});
