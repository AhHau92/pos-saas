/**
 * Client-safe exports of the inventory module (no database code).
 * Client components import from "@/modules/inventory/client", never from "@/modules/inventory".
 */
export {
  normalizeIdentifier,
  isValidImei,
  identifierKey,
  normalizeGrade,
  parseBatteryHealth,
  parseIdentifierInput,
  UNIT_GRADES,
} from "./imei";
export type { ParsedIdentifier, UnitGrade } from "./imei";
export {
  canBeReacquired,
  canTransition,
  UNIT_STATUSES,
  UNIT_STATUS_LABELS,
  UNIT_TRANSITIONS,
  NOT_FOR_SALE,
  COST_CHANGEABLE,
  MOVEMENT_TYPE_LABELS,
  HOLD_REASONS,
  unitStatusText,
} from "./unit-state";
export type { UnitStatus } from "./unit-state";
export type { AvailableUnit, UnitListItem } from "./inventory.queries";
export * from "./stocktake";
export type { StocktakeScanResult } from "./stocktake.service";
export type {
  StocktakeListItem,
  StocktakeDetail,
  StocktakeStatusValue,
  StocktakeScanRow,
  StocktakeMissingRow,
  StocktakeExtraRow,
  StocktakeQuantityRow,
  StocktakeResultLine,
} from "./stocktake.queries";

export const ADJUSTMENT_REASON_OPTIONS = [
  { value: "OPENING_STOCK", label: "Opening stock" },
  { value: "STOCK_COUNT", label: "Stock count" },
  { value: "DAMAGED", label: "Damaged" },
  { value: "LOST", label: "Lost / stolen" },
  { value: "FOUND", label: "Found" },
  { value: "REPAIRED", label: "Repaired" },
  { value: "SKU_CHANGE", label: "Model / condition changed" },
  { value: "OTHER", label: "Other" },
] as const;
