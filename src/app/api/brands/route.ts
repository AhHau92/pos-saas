import { readJson, tenantRoute } from "@/lib/api/handler";
import { createCatalogEntry } from "@/modules/products";

export const POST = tenantRoute(async ({ req, ctx }) => createCatalogEntry(ctx, "brand", await readJson(req)));
