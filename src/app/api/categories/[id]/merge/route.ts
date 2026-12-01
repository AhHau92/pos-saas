import { readJson, tenantRoute } from "@/lib/api/handler";
import { mergeCatalogEntry } from "@/modules/products";

/** Move its products to another one and delete it */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => mergeCatalogEntry(ctx, "category", params.id, await readJson(req)));
