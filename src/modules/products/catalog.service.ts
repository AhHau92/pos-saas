/**
 * Brands and categories: one list each, managed in Products → Brands / Categories.
 * Names are unique without case / extra spaces. Products reference them by id, so a rename (Apple → Apple 1)
 * shows on every product, search, report and export at once. Merge moves the products of a duplicate to the
 * one to keep and deletes the duplicate. Delete only when no product uses it. See docs/04-business-flows.md §14.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { idSchema, parseInput } from "@/lib/validation";
import { CATALOG_LABELS, normalizeCatalogName, type CatalogKind } from "./catalog";

type Entry = { id: string; name: string };

/** The same operations on the Brand and the Category table. */
type Ops = {
  find: (tx: TenantTx, id: string) => Promise<Entry | null>;
  findByName: (tx: TenantTx, name: string, excludeId?: string) => Promise<Entry | null>;
  create: (tx: TenantTx, name: string) => Promise<Entry>;
  rename: (tx: TenantTx, id: string, name: string) => Promise<void>;
  remove: (tx: TenantTx, id: string) => Promise<void>;
  countProducts: (tx: TenantTx, id: string) => Promise<number>;
  moveProducts: (tx: TenantTx, fromId: string, toId: string) => Promise<number>;
};

const OPS: Record<CatalogKind, Ops> = {
  brand: {
    find: (tx, id) => tx.brand.findUnique({ where: { id }, select: { id: true, name: true } }),
    findByName: (tx, name, excludeId) =>
      tx.brand.findFirst({
        where: { name: { equals: name, mode: "insensitive" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true, name: true },
      }),
    create: (tx, name) => tx.brand.create({ data: { name }, select: { id: true, name: true } }),
    rename: async (tx, id, name) => {
      await tx.brand.update({ where: { id }, data: { name } });
    },
    remove: async (tx, id) => {
      await tx.brand.delete({ where: { id } });
    },
    countProducts: (tx, id) => tx.product.count({ where: { brandId: id } }),
    moveProducts: async (tx, fromId, toId) => (await tx.product.updateMany({ where: { brandId: fromId }, data: { brandId: toId } })).count,
  },
  category: {
    find: (tx, id) => tx.category.findUnique({ where: { id }, select: { id: true, name: true } }),
    findByName: (tx, name, excludeId) =>
      tx.category.findFirst({
        where: { name: { equals: name, mode: "insensitive" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true, name: true },
      }),
    create: (tx, name) => tx.category.create({ data: { name }, select: { id: true, name: true } }),
    rename: async (tx, id, name) => {
      await tx.category.update({ where: { id }, data: { name } });
    },
    remove: async (tx, id) => {
      await tx.category.delete({ where: { id } });
    },
    countProducts: (tx, id) => tx.product.count({ where: { categoryId: id } }),
    moveProducts: async (tx, fromId, toId) => (await tx.product.updateMany({ where: { categoryId: fromId }, data: { categoryId: toId } })).count,
  },
};

const nameSchema = z.object({ name: z.string().max(60, "At most 60 characters") });
const mergeSchema = z.object({ intoId: idSchema });

function cleanName(kind: CatalogKind, raw: string): string {
  const name = normalizeCatalogName(raw);
  if (!name) throw new ValidationError(`Enter the ${CATALOG_LABELS[kind].one.toLowerCase()} name`);
  return name;
}

async function load(tx: TenantTx, kind: CatalogKind, id: string): Promise<Entry> {
  const entry = await OPS[kind].find(tx, id);
  if (!entry) throw new NotFoundError(`${CATALOG_LABELS[kind].one} not found`);
  return entry;
}

async function assertNameFree(tx: TenantTx, kind: CatalogKind, name: string, excludeId?: string) {
  const other = await OPS[kind].findByName(tx, name, excludeId);
  if (other) {
    throw new ConflictError(
      `${CATALOG_LABELS[kind].one} "${other.name}" already exists${excludeId ? ` — to put the two together, use Merge` : ""}`,
    );
  }
}

export async function createCatalogEntry(ctx: ServiceContext, kind: CatalogKind, input: unknown): Promise<Entry> {
  assertCan(ctx, "products.manage");
  const name = cleanName(kind, parseInput(nameSchema, input).name);
  return ctx.db.$transaction(async (tx) => {
    await assertNameFree(tx, kind, name);
    return OPS[kind].create(tx, name);
  });
}

/** Rename: every product with it shows the new name (they point to it by id). */
export async function renameCatalogEntry(ctx: ServiceContext, kind: CatalogKind, id: string, input: unknown): Promise<Entry> {
  assertCan(ctx, "products.manage");
  const name = cleanName(kind, parseInput(nameSchema, input).name);
  return ctx.db.$transaction(async (tx) => {
    const entry = await load(tx, kind, id);
    // changing only the capital letters of its own name ("apple" → "Apple") is fine
    await assertNameFree(tx, kind, name, entry.id);
    await OPS[kind].rename(tx, entry.id, name);
    return { id: entry.id, name };
  });
}

/** Merge a duplicate into the one to keep: its products move over, then it is deleted. */
export async function mergeCatalogEntry(ctx: ServiceContext, kind: CatalogKind, id: string, input: unknown): Promise<{ moved: number; into: Entry }> {
  assertCan(ctx, "products.manage");
  const { intoId } = parseInput(mergeSchema, input);
  if (intoId === id) throw new ValidationError(`Choose another ${CATALOG_LABELS[kind].one.toLowerCase()} to merge into`);
  return ctx.db.$transaction(async (tx) => {
    const entry = await load(tx, kind, id);
    const into = await load(tx, kind, intoId);
    const moved = await OPS[kind].moveProducts(tx, entry.id, into.id);
    await OPS[kind].remove(tx, entry.id);
    return { moved, into };
  });
}

/** Delete — only when no product uses it (otherwise merge it into another one). */
export async function deleteCatalogEntry(ctx: ServiceContext, kind: CatalogKind, id: string): Promise<{ ok: true }> {
  assertCan(ctx, "products.manage");
  return ctx.db.$transaction(async (tx) => {
    const entry = await load(tx, kind, id);
    const used = await OPS[kind].countProducts(tx, entry.id);
    if (used > 0) {
      throw new ConflictError(`${entry.name} is used by ${used} product(s) — merge it into another ${CATALOG_LABELS[kind].one.toLowerCase()} instead`);
    }
    await OPS[kind].remove(tx, entry.id);
    return { ok: true as const };
  });
}

/** Product form: the chosen brand / category by id (null = none). */
export async function loadCatalogEntry(tx: TenantTx, kind: CatalogKind, id: string | null): Promise<Entry | null> {
  if (!id) return null;
  const entry = await OPS[kind].find(tx, id);
  if (!entry) throw new ValidationError(`${CATALOG_LABELS[kind].one} not found — it may have been merged or deleted. Reload the page.`);
  return entry;
}

/** Excel import / system products: an existing one with this name (any capitals / spaces), or a new one. */
export async function findOrCreateCatalogEntry(tx: TenantTx, kind: CatalogKind, rawName: string | null | undefined): Promise<string | null> {
  const name = normalizeCatalogName(rawName ?? "");
  if (!name) return null;
  const existing = await OPS[kind].findByName(tx, name);
  if (existing) return existing.id;
  return (await OPS[kind].create(tx, name)).id;
}
