import { tenantRoute } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { assertCan } from "@/lib/service-context";
import { XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import { buildImportTemplate, IMPORT_SLUGS } from "@/modules/imports";

/** GET → the Excel template for this import (with the shop's outlets and SKUs for opening stock). */
export const GET = tenantRoute<{ type: string }>(async ({ ctx, params }) => {
  assertCan(ctx, "data.import");
  const type = IMPORT_SLUGS[params.type];
  if (!type) throw new NotFoundError("Unknown import type");
  const bytes = await buildImportTemplate(ctx.db, type);
  return new Response(bytes, {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="import-${params.type}-template.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});
