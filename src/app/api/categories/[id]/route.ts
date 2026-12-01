import { readJson, tenantRoute } from "@/lib/api/handler";
import { deleteCatalogEntry, renameCatalogEntry } from "@/modules/products";

/** Rename (every product shows the new name) */
export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => renameCatalogEntry(ctx, "category", params.id, await readJson(req)));
/** Delete (only when no product uses it) */
export const DELETE = tenantRoute<{ id: string }>(async ({ ctx, params }) => deleteCatalogEntry(ctx, "category", params.id));
