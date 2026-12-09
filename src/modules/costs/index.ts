/**
 * Costs module — cost corrections for human error: "the cost was wrong from the start" for a goods receipt's line
 * (purchasing uses the engine), a stock-in adjustment's line (opening stock, found, stocktake extras) and a single phone;
 * "Change average cost" of a quantity item.
 * Writes only through the owning modules (inventory, sales, transfers) plus its own CostCorrection history.
 */
export {
  emptyPlan,
  planUnits,
  applyUnits,
  planQuantity,
  applyQuantity,
  type CostLinePlan,
  type CostCorrectionResult,
} from "./engine";
export {
  changePhoneCost,
  correctAdjustmentCosts,
  type PhoneCostMode,
  type PhoneCostResult,
  type AdjustmentCostsResult,
} from "./corrections.service";
export { changeAverageCost, type AverageCostResult } from "./average-cost.service";
export {
  stockInLines,
  listStockInHistory,
  listCostCorrections,
  type StockInLine,
  type StockInHistoryRow,
  type CostCorrectionItem,
} from "./corrections.queries";
