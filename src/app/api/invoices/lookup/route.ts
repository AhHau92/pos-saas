import { z } from "zod";
import { readJson, tenantRoute } from "@/lib/api/handler";
import { parseInput } from "@/lib/validation";
import { lookupInvoiceUnits } from "@/modules/sales";

const schema = z.object({ identifiers: z.array(z.string().max(40)).max(500), outletId: z.string().min(1).max(64) });

/** POST { identifiers: [IMEI…], outletId } → the units in stock there, and the ones that cannot be invoiced */
export const POST = tenantRoute(async ({ req, ctx }) => lookupInvoiceUnits(ctx, parseInput(schema, await readJson(req))));
