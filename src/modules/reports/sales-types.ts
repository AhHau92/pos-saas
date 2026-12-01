/**
 * "By type" in the sales report: a top-level split worked out from data every product already has — no extra field
 * to fill in. Devices = products tracked by IMEI / serial (phones, tablets, watches), split new / used / refurbished
 * by the variant's condition; accessories = products counted by quantity; repairs = the repair service line; other
 * services = the rest. Pure module.
 */

export type SalesType = "DEVICE_NEW" | "DEVICE_USED" | "DEVICE_REFURBISHED" | "ACCESSORY" | "REPAIR" | "SERVICE";

/** Display order */
export const SALES_TYPES: SalesType[] = ["DEVICE_NEW", "DEVICE_USED", "DEVICE_REFURBISHED", "ACCESSORY", "REPAIR", "SERVICE"];

export const SALES_TYPE_LABELS: Record<SalesType, string> = {
  DEVICE_NEW: "Devices · new",
  DEVICE_USED: "Devices · used",
  DEVICE_REFURBISHED: "Devices · refurbished",
  ACCESSORY: "Accessories & items counted by quantity",
  REPAIR: "Repairs",
  SERVICE: "Other services",
};

export function salesTypeOf(line: {
  productType: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE";
  condition: "NEW" | "USED" | "REFURBISHED";
  /** The repair service line (sale item SKU = REPAIR_SERVICE_SKU) */
  repair: boolean;
}): SalesType {
  if (line.repair) return "REPAIR";
  if (line.productType === "SERVICE") return "SERVICE";
  if (line.productType === "NON_SERIALIZED") return "ACCESSORY";
  return line.condition === "USED" ? "DEVICE_USED" : line.condition === "REFURBISHED" ? "DEVICE_REFURBISHED" : "DEVICE_NEW";
}
