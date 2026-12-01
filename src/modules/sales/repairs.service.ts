/**
 * Repair jobs: take in a customer's device → check → quote → customer approves → repair (in the shop or at an
 * outside repairer) → ready → customer collects and pays at the POS (one "Repair service" sale line whose cost is
 * the parts + outside repairer cost). Parts from stock are deducted when added to the job (REPAIR_PART movement)
 * and go back to stock if removed (REPAIR_PART_RETURN). See docs/04-business-flows.md §13.
 */
import { z } from "zod";
import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { REPAIR_SERVICE_SKU } from "@/lib/system-skus";
import { parseDateInput } from "@/lib/time";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, quantitySchema, requiredText } from "@/lib/validation";
import { issueStock, normalizeIdentifier, returnStock, type DocumentRef } from "@/modules/inventory";
import { ensureSystemServiceVariant } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";
import { resolveSaleCustomer, saleCustomerSchema } from "./customers.service";
import {
  canMoveRepair,
  REPAIR_ACTIVE,
  REPAIR_CONDITION_CHECKS,
  REPAIR_CONDITION_VALUES,
  REPAIR_STATUS_LABELS,
  repairLineDescription,
  repairTotals,
  type RepairStatusValue,
} from "./repairs";

/** The system service product every repair is sold as (SKU in src/lib/system-skus.ts). */
export { REPAIR_SERVICE_SKU };

export async function ensureRepairServiceVariant(tx: TenantTx): Promise<{ id: string }> {
  return ensureSystemServiceVariant(tx, { sku: REPAIR_SERVICE_SKU, name: "Repair service", categoryName: "Repairs" });
}

const conditionSchema = z.object(
  Object.fromEntries(REPAIR_CONDITION_CHECKS.map((c) => [c.key, z.enum(REPAIR_CONDITION_VALUES).optional().nullable()])),
);

const dateText = optionalText(10);

function readDate(value: string | null | undefined, label: string): Date | null {
  if (!emptyToNull(value)) return null;
  const date = parseDateInput(value!);
  if (!date) throw new ValidationError(`${label}: choose a valid date`);
  return date;
}

function cleanCondition(raw: Record<string, unknown> | null | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") out[k] = v;
  return out;
}

function cleanIdentifier(value: string | null | undefined): string | null {
  const text = emptyToNull(value);
  return text ? normalizeIdentifier(text) || null : null;
}

const ref = (job: { id: string; number: string }): DocumentRef => ({ refType: "REPAIR", refId: job.id, refNo: job.number });

/** Locks the job for the change; only staff of the job's outlet may change it. */
async function lockJob(tx: TenantTx, ctx: ServiceContext, id: string) {
  await tx.$queryRaw`SELECT id FROM "RepairJob" WHERE id = ${id} FOR UPDATE`;
  const job = await tx.repairJob.findUnique({ where: { id }, include: { lines: true, customer: true } });
  if (!job) throw new NotFoundError("Repair job not found");
  assertWorksAt(ctx, job.outletId, "this repair's outlet");
  return job;
}

function assertActive(job: { number: string; status: RepairStatusValue }) {
  if (!REPAIR_ACTIVE.includes(job.status)) throw new ConflictError(`${job.number} is ${REPAIR_STATUS_LABELS[job.status].toLowerCase()}`);
}

async function logUpdate(tx: TenantTx, ctx: ServiceContext, jobId: string, status: RepairStatusValue, note: string | null) {
  await tx.repairUpdate.create({ data: { jobId, status, note, userId: ctx.userId } });
}

// ───────────────────────── intake ─────────────────────────

const createSchema = z.object({
  customer: saleCustomerSchema,
  device: requiredText(120),
  identifier: optionalText(40),
  problem: requiredText(1000),
  condition: conditionSchema.optional().nullable(),
  accessories: optionalText(200),
  estimateCents: centsSchema.optional().nullable(),
  expectedAt: dateText,
  notes: optionalText(1000),
});

export async function createRepairJob(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(createSchema, input);
  const expectedAt = readDate(data.expectedAt, "Expected ready");
  return ctx.db.$transaction(
    async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: ctx.outletId } });
      if (!outlet || !outlet.isActive) throw new ValidationError("Current outlet is not active");
      const customerId = await resolveSaleCustomer(tx, data.customer);
      if (!customerId) throw new ValidationError("Enter the customer's name and phone number");
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
      if (!customer.phone) throw new ValidationError("Enter the customer's phone number — needed to tell them when the device is ready");
      const profile = await getBusinessProfile(tx);
      await ensureRepairServiceVariant(tx); // the product the repair is sold as at the POS
      const number = await nextDocumentNumber(tx, "RJ");
      const job = await tx.repairJob.create({
        data: {
          number,
          outletId: outlet.id,
          customerId,
          device: data.device,
          identifier: cleanIdentifier(data.identifier),
          problem: data.problem,
          condition: cleanCondition(data.condition),
          accessories: emptyToNull(data.accessories),
          estimateCents: data.estimateCents ?? null,
          expectedAt,
          warrantyDays: profile.repairWarrantyDays > 0 ? profile.repairWarrantyDays : null,
          notes: emptyToNull(data.notes),
          createdById: ctx.userId,
        },
      });
      await logUpdate(tx, ctx, job.id, "RECEIVED", "Device received");
      return { id: job.id, number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

const detailsSchema = z.object({
  device: requiredText(120),
  identifier: optionalText(40),
  problem: requiredText(1000),
  accessories: optionalText(200),
  estimateCents: centsSchema.optional().nullable(),
  expectedAt: dateText,
  warrantyDays: z.number().int().min(0).max(3650).optional().nullable(),
  notes: optionalText(1000),
});

/** Edit the job's details (not the status, lines or money). */
export async function updateRepairDetails(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(detailsSchema, input);
  const expectedAt = readDate(data.expectedAt, "Expected ready");
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    assertActive(job);
    await tx.repairJob.update({
      where: { id: job.id },
      data: {
        device: data.device,
        identifier: cleanIdentifier(data.identifier),
        problem: data.problem,
        accessories: emptyToNull(data.accessories),
        estimateCents: data.estimateCents ?? null,
        expectedAt,
        warrantyDays: data.warrantyDays ? data.warrantyDays : null,
        notes: emptyToNull(data.notes),
      },
    });
    return { ok: true as const };
  });
}

// ───────────────────────── status ─────────────────────────

const statusSchema = z.object({
  to: z.enum(["QUOTED", "IN_PROGRESS", "WAITING_PARTS", "SENT_OUT", "READY"]),
  note: optionalText(500),
  /** SENT_OUT: who repairs it */
  vendorName: optionalText(120),
  /** Back from the outside repairer: what they charged us */
  vendorCostCents: centsSchema.optional().nullable(),
  /** READY: repaired or not */
  outcome: z.enum(["REPAIRED", "NOT_REPAIRED"]).optional().nullable(),
  expectedAt: dateText,
});

export async function changeRepairStatus(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ status: RepairStatusValue }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(statusSchema, input);
  const expectedAt = readDate(data.expectedAt, "Expected ready");
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    assertActive(job);
    const from = job.status;
    const to = data.to;
    if (!canMoveRepair(from, to)) {
      throw new ConflictError(`${job.number} cannot go from "${REPAIR_STATUS_LABELS[from]}" to "${REPAIR_STATUS_LABELS[to]}"`);
    }
    const now = new Date();
    const patch: Prisma.RepairJobUpdateInput = { status: to };
    const notes: string[] = [];
    // coming back from the outside repairer
    if (from === "SENT_OUT") {
      patch.backAt = now;
      if (data.vendorCostCents !== undefined && data.vendorCostCents !== null) patch.vendorCostCents = data.vendorCostCents;
      notes.push(`Back from ${job.vendorName ?? "outside repairer"}`);
    }
    switch (to) {
      case "QUOTED": {
        if (job.lines.length === 0) throw new ValidationError("Add the repair charges (labour / parts) first — they are the quote");
        patch.quotedAt = now;
        patch.approvedAt = null;
        notes.push("Quote given to the customer");
        break;
      }
      case "IN_PROGRESS": {
        if (from === "QUOTED") {
          patch.approvedAt = now;
          notes.push("Customer approved the quote");
        }
        if (from === "READY") {
          patch.outcome = null;
          patch.readyAt = null;
          notes.push("Reopened");
        }
        break;
      }
      case "SENT_OUT": {
        const vendorName = emptyToNull(data.vendorName) ?? job.vendorName;
        if (!vendorName) throw new ValidationError("Enter who repairs it (outside repairer)");
        patch.vendorName = vendorName;
        patch.repairBy = "OUTSIDE";
        patch.sentOutAt = now;
        patch.backAt = null;
        notes.push(`Sent to ${vendorName}`);
        break;
      }
      case "READY": {
        if (!data.outcome) throw new ValidationError("Was the device repaired?");
        patch.outcome = data.outcome;
        patch.readyAt = now;
        notes.push(data.outcome === "REPAIRED" ? "Repaired — ready for pickup" : "Not repaired — ready for pickup");
        break;
      }
      case "WAITING_PARTS":
        break;
    }
    if (expectedAt) patch.expectedAt = expectedAt;
    await tx.repairJob.update({ where: { id: job.id }, data: patch });
    const note = [notes.join(" · "), emptyToNull(data.note) ?? ""].filter(Boolean).join(" — ");
    await logUpdate(tx, ctx, job.id, to, note || null);
    return { status: to };
  });
}

const noteSchema = z.object({ note: requiredText(500) });

/** A note on the timeline (status unchanged), e.g. "Customer called, will come Saturday". */
export async function addRepairNote(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(noteSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    await logUpdate(tx, ctx, job.id, job.status, data.note);
    return { ok: true as const };
  });
}

// ───────────────────────── charges (labour / parts) ─────────────────────────

const lineSchema = z.object({
  kind: z.enum(["LABOUR", "PART_STOCK", "PART_OTHER"]),
  description: optionalText(160),
  variantId: idSchema.optional().nullable(),
  quantity: quantitySchema.max(100),
  /** Charged to the customer, each, incl. GST */
  priceCents: centsSchema,
  /** PART_OTHER: what we paid, each */
  costCents: centsSchema.optional().nullable(),
});

export async function addRepairLine(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(lineSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    assertActive(job);
    if (job.status === "READY") throw new ConflictError(`${job.number} is ready for pickup — reopen it to change the charges`);

    if (data.kind === "PART_STOCK") {
      if (!data.variantId) throw new ValidationError("Choose the part");
      const variant = await tx.productVariant.findUnique({ where: { id: data.variantId }, include: { product: true } });
      if (!variant || !variant.isActive || !variant.product.isActive) throw new ValidationError("Choose an active product");
      if (variant.product.type !== "NON_SERIALIZED") {
        throw new ValidationError("Only parts counted by quantity can be used here (not phones tracked by IMEI, not services)");
      }
      // the part comes out of the stock of the outlet where the technician is working
      const issued = await issueStock(tx, {
        outletId: ctx.outletId,
        variantId: variant.id,
        quantity: data.quantity,
        movementType: "REPAIR_PART",
        unitStatus: "SOLD",
        ref: ref(job),
        userId: ctx.userId,
        note: `Used in repair ${job.number}`,
      });
      const line = await tx.repairLine.create({
        data: {
          jobId: job.id,
          kind: "PART_STOCK",
          description: emptyToNull(data.description) ?? issued.label,
          variantId: variant.id,
          outletId: ctx.outletId,
          quantity: data.quantity,
          priceCents: data.priceCents,
          costCents: issued.unitCostCents,
        },
      });
      return { id: line.id };
    }

    const description = emptyToNull(data.description);
    if (!description) throw new ValidationError(data.kind === "LABOUR" ? "Describe the work, e.g. Screen replacement" : "Describe the part");
    const line = await tx.repairLine.create({
      data: {
        jobId: job.id,
        kind: data.kind,
        description,
        quantity: data.quantity,
        priceCents: data.priceCents,
        costCents: data.kind === "PART_OTHER" ? (data.costCents ?? 0) : 0,
      },
    });
    return { id: line.id };
  });
}

/** Remove a charge. A part from stock goes back to the stock it came from (it was not used). */
export async function removeRepairLine(ctx: ServiceContext, jobId: string, lineId: string): Promise<{ ok: true }> {
  assertCan(ctx, "repairs.manage");
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    assertActive(job);
    if (job.status === "READY") throw new ConflictError(`${job.number} is ready for pickup — reopen it to change the charges`);
    const line = job.lines.find((l) => l.id === lineId);
    if (!line) throw new NotFoundError("Charge not found");
    if (line.kind === "PART_STOCK" && line.variantId && line.outletId) {
      await returnStock(tx, {
        outletId: line.outletId,
        variantId: line.variantId,
        quantity: line.quantity,
        disposition: "RESTOCK",
        unitCostCents: line.costCents,
        movementType: "REPAIR_PART_RETURN",
        ref: ref(job),
        userId: ctx.userId,
        note: `Not used in repair ${job.number}`,
      });
    }
    await tx.repairLine.delete({ where: { id: line.id } });
    return { ok: true as const };
  });
}

// ───────────────────────── hand back / cancel ─────────────────────────

/** Nothing to pay (not repaired, no charge): the customer takes the device back without a sale. */
export async function handBackRepair(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "repairs.manage");
  const data = parseInput(z.object({ note: optionalText(500) }), input ?? {});
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    if (job.status !== "READY") throw new ConflictError(`${job.number} is not ready for pickup`);
    if (job.outletId !== ctx.outletId) throw new ValidationError(`${job.number} is collected at its own outlet — switch outlet first`);
    if (repairTotals(job.lines, 0).chargeCents > 0) throw new ValidationError("There is a charge — collect it at the POS");
    await tx.repairJob.update({ where: { id: job.id }, data: { status: "COLLECTED", collectedAt: new Date() } });
    await logUpdate(tx, ctx, job.id, "COLLECTED", ["Collected — no charge", emptyToNull(data.note)].filter(Boolean).join(" — "));
    return { ok: true as const };
  });
}

/** Manager: the customer takes the device back unrepaired / unpaid. Parts from stock already used stay used. */
export async function cancelRepair(ctx: ServiceContext, jobId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "repairs.cancel");
  const data = parseInput(z.object({ reason: requiredText(300) }), input);
  return ctx.db.$transaction(async (tx) => {
    const job = await lockJob(tx, ctx, jobId);
    assertActive(job);
    await tx.repairJob.update({ where: { id: job.id }, data: { status: "CANCELLED", cancelReason: data.reason, collectedAt: new Date() } });
    await logUpdate(tx, ctx, job.id, "CANCELLED", data.reason);
    return { ok: true as const };
  });
}

// ───────────────────────── collection at the POS ─────────────────────────

export type RepairCollection = { id: string; number: string; variantId: string; description: string; costCents: number; customerId: string };

/**
 * At checkout (inside the sale's transaction): the job must be ready at this outlet and its line in the cart at
 * the job's charge. Returns the text and cost (parts + outside repairer) to store on that sale line.
 */
export async function prepareRepairCollection(
  tx: TenantTx,
  ctx: ServiceContext,
  jobId: string,
  lines: { variantId: string; quantity: number; unitPriceCents: number }[],
): Promise<RepairCollection> {
  assertCan(ctx, "repairs.manage");
  const job = await lockJob(tx, ctx, jobId);
  if (job.status !== "READY") throw new ConflictError(`Repair ${job.number} is ${REPAIR_STATUS_LABELS[job.status].toLowerCase()}, not ready for pickup`);
  if (job.outletId !== ctx.outletId) throw new ValidationError(`Repair ${job.number} is collected at its own outlet — switch outlet first`);
  const variant = await ensureRepairServiceVariant(tx);
  const totals = repairTotals(job.lines, job.vendorCostCents);
  const inCart = lines.filter((l) => l.variantId === variant.id);
  if (inCart.length !== 1 || inCart[0].quantity !== 1) throw new ValidationError(`Repair ${job.number} must be in the cart once`);
  if (inCart[0].unitPriceCents !== totals.chargeCents) {
    throw new ValidationError(`Repair ${job.number}: the charges changed — open it from the repair page again`);
  }
  if (totals.chargeCents === 0) throw new ValidationError(`Repair ${job.number} has no charge — hand it back from the repair page`);
  return {
    id: job.id,
    number: job.number,
    variantId: variant.id,
    description: repairLineDescription(job),
    costCents: totals.costCents,
    customerId: job.customerId,
  };
}

export async function completeRepairCollection(tx: TenantTx, ctx: ServiceContext, jobId: string, sale: { id: string; number: string }): Promise<void> {
  await tx.repairJob.update({ where: { id: jobId }, data: { status: "COLLECTED", collectedAt: new Date(), saleId: sale.id } });
  await logUpdate(tx, ctx, jobId, "COLLECTED", `Collected and paid — ${sale.number}`);
}

/** Checkout: the repair service product is sold only through a repair job. */
export async function repairServiceVariantId(tx: TenantTx): Promise<string | null> {
  const variant = await tx.productVariant.findUnique({ where: { sku: REPAIR_SERVICE_SKU }, select: { id: true } });
  return variant?.id ?? null;
}
