import { readJson, tenantRoute } from "@/lib/api/handler";
import { createCatalogEntry } from "@/modules/products";

export const POST = tenantRoute(async ({ req, ctx }) => createCatalogEntry(ctx, "category", await readJson(req)));
