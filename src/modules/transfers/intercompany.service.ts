/**
 * Inter-company invoices (ICI-…): a transfer between outlets of different companies is a sale between the companies.
 * After the transfer is finished, the sending company invoices the receiving one for what actually arrived, at cost,
 * with GST if the user chooses (only when the seller is GST-registered). Documents only — payment between the
 * companies is not tracked. See docs/04-business-flows.md §21.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, worksAt, type ServiceContext } from "@/lib/service-context";
import { parseInput, requiredText } from "@/lib/validation";
import { getOutletTax } from "@/modules/outlets";
import { variantLabel } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";

export type IntercompanyParty = {
  name: string;
  registrationNo: string | null;
  taxRegistrationNo: string | null;
  address: string | null;
  outletCode: string;
  outletName: string;
};

/** The legal company of an outlet (its Company, or the business profile) — the key tells two companies apart. */
export async function outletCompany(db: TenantTx, outletId: string): Promise<{ key: string; party: IntercompanyParty; gstRegistered: boolean; taxRateBps: number }> {
  const profile = await getBusinessProfile(db);
  const outlet = await db.outlet.findUnique({ where: { id: outletId }, include: { company: true } });
  if (!outlet) throw new NotFoundError("Outlet not found");
  const tax = await getOutletTax(db, outletId, profile);
  const company = outlet.company && outlet.company.isActive ? outlet.company : null;
  return {
    key: company ? company.id : "business",
    gstRegistered: tax.gstRegistered,
    taxRateBps: tax.taxRateBps,
    party: {
      name: tax.legalName ?? profile.name,
      registrationNo: tax.registrationNo,
      taxRegistrationNo: tax.taxRegistrationNo,
      address: outlet.address ?? profile.address,
      outletCode: outlet.code,
      outletName: outlet.name,
    },
  };
}

function assertWorksAtEither(ctx: ServiceContext, transfer: { fromOutletId: string; toOutletId: string }) {
  if (!worksAt(ctx, transfer.fromOutletId) && !worksAt(ctx, transfer.toOutletId)) {
    throw new ForbiddenError("You do not work at either outlet of this transfer");
  }
}

const issueSchema = z.object({ addGst: z.boolean() });

export async function issueIntercompanyInvoice(ctx: ServiceContext, transferId: string, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "transfers.manage");
  const data = parseInput(issueSchema, input);
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "StockTransfer" WHERE id = ${transferId} FOR UPDATE`;
    const transfer = await tx.stockTransfer.findUnique({ where: { id: transferId }, include: { intercompanyInvoices: true } });
    if (!transfer) throw new NotFoundError("Transfer not found");
    assertWorksAtEither(ctx, transfer);
    if (transfer.status !== "RECEIVED" && transfer.status !== "CLOSED") {
      throw new ValidationError("Receive the transfer (and settle anything missing) first — the invoice is for what actually arrived");
    }
    const live = transfer.intercompanyInvoices.find((i) => !i.voidedAt);
    if (live) throw new ConflictError(`${live.number} is already issued for this transfer — void it first to issue it again`);
    const [seller, buyer] = await Promise.all([outletCompany(tx, transfer.fromOutletId), outletCompany(tx, transfer.toOutletId)]);
    if (seller.key === buyer.key) throw new ValidationError("Both outlets belong to the same company — no invoice is needed");
    if (data.addGst && !seller.gstRegistered) throw new ValidationError(`${seller.party.name} is not GST-registered — it cannot charge GST`);

    // what arrived, at the cost it was moved at
    const moves = await tx.inventoryMovement.findMany({
      where: { refType: "TRANSFER", refId: transfer.id, type: "TRANSFER_IN" },
      include: { variant: { include: { product: true } }, stockUnit: { select: { imei: true, serialNumber: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (moves.length === 0) throw new ValidationError("Nothing from this transfer arrived — there is nothing to invoice");
    // an IMEI unit at its transfer line's cost: "Enter invoice costs" on its goods receipt corrects that line, not the ledger
    const unitLines = await tx.stockTransferItem.findMany({
      where: { transferId: transfer.id, stockUnitId: { not: null } },
      select: { stockUnitId: true, unitCostCents: true },
    });
    const unitCost = new Map(unitLines.map((l) => [l.stockUnitId!, l.unitCostCents]));
    const lines = new Map<string, { variantId: string; description: string; sku: string; imeis: string[]; quantity: number; unitCostCents: number }>();
    for (const m of moves) {
      const costCents = (m.stockUnitId ? unitCost.get(m.stockUnitId) : undefined) ?? m.unitCostCents ?? 0;
      const key = `${m.variantId}|${costCents}`;
      const line = lines.get(key) ?? {
        variantId: m.variantId,
        description: variantLabel(m.variant.product.name, m.variant),
        sku: m.variant.sku,
        imeis: [],
        quantity: 0,
        unitCostCents: costCents,
      };
      line.quantity += m.quantity;
      const id = m.stockUnit?.imei ?? m.stockUnit?.serialNumber;
      if (id) line.imeis.push(id);
      lines.set(key, line);
    }
    const subtotalCents = [...lines.values()].reduce((s, l) => s + l.quantity * l.unitCostCents, 0);
    const taxRateBps = data.addGst ? seller.taxRateBps : 0;
    const taxCents = Math.round((subtotalCents * taxRateBps) / 10000);
    const profile = await getBusinessProfile(tx);
    const number = await nextDocumentNumber(tx, "ICI");
    const invoice = await tx.intercompanyInvoice.create({
      data: {
        number,
        transferId: transfer.id,
        seller: seller.party,
        buyer: buyer.party,
        addGst: data.addGst,
        taxRateBps,
        subtotalCents,
        taxCents,
        totalCents: subtotalCents + taxCents,
        currency: profile.currency,
        taxName: profile.taxName,
        createdById: ctx.userId,
        lines: {
          create: [...lines.values()].map((l) => ({ ...l, amountCents: l.quantity * l.unitCostCents })),
        },
      },
    });
    return { id: invoice.id, number };
  });
}

const voidSchema = z.object({ reason: requiredText(300) });

/** Wrong (e.g. GST chosen wrongly): kept for the record; a new one can be issued. */
export async function voidIntercompanyInvoice(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "transfers.manage");
  const data = parseInput(voidSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const invoice = await tx.intercompanyInvoice.findUnique({ where: { id }, include: { transfer: true } });
    if (!invoice) throw new NotFoundError("Invoice not found");
    assertWorksAtEither(ctx, invoice.transfer);
    const voided = await tx.intercompanyInvoice.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: ctx.userId, voidReason: data.reason },
    });
    if (voided.count === 0) throw new ConflictError(`${invoice.number} is already voided`);
    return { id };
  });
}
