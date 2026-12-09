import { z } from "zod";
import type { TenantDb, TenantTx } from "@/lib/db/tenant";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { emptyToNull, optionalEmail, optionalText, parseInput, requiredText } from "@/lib/validation";

export type BusinessProfileDTO = {
  name: string;
  registrationNo: string | null;
  taxRegistrationNo: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  taxName: string;
  /** 900 = 9% */
  taxRateBps: number;
  taxInclusive: boolean;
  receiptFooter: string | null;
  /** Receipts list all active outlets at the bottom (shops with 2 or more outlets) */
  receiptListOutlets: boolean;
  /** Company invoices: how to pay (bank, PayNow UEN) */
  invoicePaymentInfo: string | null;
  /** Calling code added to local customer numbers for WhatsApp links, e.g. "65" */
  phoneCountryCode: string;
  /** Trade-ins: seller's ID number + address required (Singapore secondhand dealers) */
  tradeInRequireSellerId: boolean;
  /** Trade-ins: staff must confirm the Police screening */
  tradeInRequirePoliceCheck: boolean;
  /** Cash drawer: the POS sells only after the drawer is opened */
  cashRequireOpenDrawer: boolean;
  /** Cash drawer: cashiers count before they see the expected cash */
  cashBlindClose: boolean;
  /** Repairs: default warranty in days (0 = none) */
  repairWarrantyDays: number;
  /** Repairs: terms on the repair ticket (null = built-in wording) */
  repairTerms: string | null;
  /** Warranty on what is sold, in days by condition (0 = none); a product can have its own */
  warrantyNewDays: number;
  warrantyUsedDays: number;
  warrantyRefurbishedDays: number;
  warrantyAccessoryDays: number;
};

type ProfileRow = {
  name: string;
  registrationNo: string | null;
  taxRegistrationNo: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  taxName: string;
  taxRateBps: number;
  taxInclusive: boolean;
  receiptFooter: string | null;
  receiptListOutlets: boolean;
  invoicePaymentInfo: string | null;
  phoneCountryCode: string;
  tradeInRequireSellerId: boolean;
  tradeInRequirePoliceCheck: boolean;
  cashRequireOpenDrawer: boolean;
  cashBlindClose: boolean;
  repairWarrantyDays: number;
  repairTerms: string | null;
  warrantyNewDays: number;
  warrantyUsedDays: number;
  warrantyRefurbishedDays: number;
  warrantyAccessoryDays: number;
};

function toDto(row: ProfileRow): BusinessProfileDTO {
  return {
    name: row.name,
    registrationNo: row.registrationNo,
    taxRegistrationNo: row.taxRegistrationNo,
    address: row.address,
    phone: row.phone,
    email: row.email,
    currency: row.currency,
    taxName: row.taxName,
    taxRateBps: row.taxRateBps,
    taxInclusive: row.taxInclusive,
    receiptFooter: row.receiptFooter,
    receiptListOutlets: row.receiptListOutlets,
    invoicePaymentInfo: row.invoicePaymentInfo,
    phoneCountryCode: row.phoneCountryCode,
    tradeInRequireSellerId: row.tradeInRequireSellerId,
    tradeInRequirePoliceCheck: row.tradeInRequirePoliceCheck,
    cashRequireOpenDrawer: row.cashRequireOpenDrawer,
    cashBlindClose: row.cashBlindClose,
    repairWarrantyDays: row.repairWarrantyDays,
    repairTerms: row.repairTerms,
    warrantyNewDays: row.warrantyNewDays,
    warrantyUsedDays: row.warrantyUsedDays,
    warrantyRefurbishedDays: row.warrantyRefurbishedDays,
    warrantyAccessoryDays: row.warrantyAccessoryDays,
  };
}

export async function getBusinessProfile(db: TenantTx): Promise<BusinessProfileDTO> {
  const row = await db.businessProfile.findUnique({ where: { id: 1 } });
  if (row) return toDto(row);
  const created = await db.businessProfile.upsert({
    where: { id: 1 },
    create: { id: 1, name: "My Shop" },
    update: {},
  });
  return toDto(created);
}

const businessProfileSchema = z.object({
  name: requiredText(120),
  registrationNo: optionalText(40),
  taxRegistrationNo: optionalText(40),
  address: optionalText(300),
  phone: optionalText(40),
  email: optionalEmail(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. SGD"),
  taxName: requiredText(20),
  taxRateBps: z.number().int().min(0).max(5000),
  taxInclusive: z.boolean(),
  receiptFooter: optionalText(500),
  receiptListOutlets: z.boolean().optional(),
  invoicePaymentInfo: optionalText(500),
  phoneCountryCode: z
    .string()
    .trim()
    .regex(/^\+?\d{1,4}$/, "Use the country calling code, e.g. 65")
    .transform((v) => v.replace("+", ""))
    .optional(),
  tradeInRequireSellerId: z.boolean().optional(),
  tradeInRequirePoliceCheck: z.boolean().optional(),
  cashRequireOpenDrawer: z.boolean().optional(),
  cashBlindClose: z.boolean().optional(),
  repairWarrantyDays: z.number().int().min(0).max(3650).optional(),
  repairTerms: optionalText(2000),
  warrantyNewDays: z.number().int().min(0).max(3650).optional(),
  warrantyUsedDays: z.number().int().min(0).max(3650).optional(),
  warrantyRefurbishedDays: z.number().int().min(0).max(3650).optional(),
  warrantyAccessoryDays: z.number().int().min(0).max(3650).optional(),
});

export async function updateBusinessProfile(ctx: ServiceContext, input: unknown): Promise<BusinessProfileDTO> {
  assertCan(ctx, "settings.manage");
  const data = parseInput(businessProfileSchema, input);
  const values = {
    name: data.name,
    registrationNo: emptyToNull(data.registrationNo),
    taxRegistrationNo: emptyToNull(data.taxRegistrationNo),
    address: emptyToNull(data.address),
    phone: emptyToNull(data.phone),
    email: emptyToNull(data.email),
    currency: data.currency,
    taxName: data.taxName,
    taxRateBps: data.taxRateBps,
    taxInclusive: data.taxInclusive,
    receiptFooter: emptyToNull(data.receiptFooter),
    ...(data.receiptListOutlets === undefined ? {} : { receiptListOutlets: data.receiptListOutlets }),
    ...(data.invoicePaymentInfo === undefined ? {} : { invoicePaymentInfo: emptyToNull(data.invoicePaymentInfo) }),
    ...(data.phoneCountryCode ? { phoneCountryCode: data.phoneCountryCode } : {}),
    ...(data.tradeInRequireSellerId === undefined ? {} : { tradeInRequireSellerId: data.tradeInRequireSellerId }),
    ...(data.tradeInRequirePoliceCheck === undefined ? {} : { tradeInRequirePoliceCheck: data.tradeInRequirePoliceCheck }),
    ...(data.cashRequireOpenDrawer === undefined ? {} : { cashRequireOpenDrawer: data.cashRequireOpenDrawer }),
    ...(data.cashBlindClose === undefined ? {} : { cashBlindClose: data.cashBlindClose }),
    ...(data.repairWarrantyDays === undefined ? {} : { repairWarrantyDays: data.repairWarrantyDays }),
    ...(data.repairTerms === undefined ? {} : { repairTerms: emptyToNull(data.repairTerms) }),
    ...(data.warrantyNewDays === undefined ? {} : { warrantyNewDays: data.warrantyNewDays }),
    ...(data.warrantyUsedDays === undefined ? {} : { warrantyUsedDays: data.warrantyUsedDays }),
    ...(data.warrantyRefurbishedDays === undefined ? {} : { warrantyRefurbishedDays: data.warrantyRefurbishedDays }),
    ...(data.warrantyAccessoryDays === undefined ? {} : { warrantyAccessoryDays: data.warrantyAccessoryDays }),
  };
  const row = await ctx.db.businessProfile.upsert({
    where: { id: 1 },
    create: { id: 1, ...values },
    update: values,
  });
  return toDto(row);
}

/** Used when a new tenant is provisioned. Does not overwrite an existing profile. */
export async function initBusinessProfile(
  db: TenantDb,
  input: { name: string; currency?: string; taxName?: string; taxRateBps?: number; taxInclusive?: boolean },
): Promise<void> {
  await db.businessProfile.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      name: input.name,
      currency: input.currency ?? "SGD",
      taxName: input.taxName ?? "GST",
      taxRateBps: input.taxRateBps ?? 900,
      taxInclusive: input.taxInclusive ?? true,
      receiptFooter: "Thank you for shopping with us!",
    },
    update: {},
  });
}
