// Write side — call ONLY inside the caller's transaction (tx)
export {
  receiveStock,
  issueStock,
  returnStock,
  receiveTransferredStock,
  returnTransferredStock,
  writeOffTransitStock,
  changeUnitStatus,
  setUnitStatus,
  holdStock,
  releaseStock,
  returnToSupplier,
  undoReturnToSupplier,
  changeUnitVariant,
  correctDeliveryUnitCosts,
  deliveryInStock,
  setAverageCost,
  type DocumentRef,
  type ReturnedToSupplier,
  type IncomingUnit,
  type IssuedStock,
  type UnitAction,
} from "./stock.service";
export {
  createAdjustment,
  createAdjustmentDocument,
  changeUnitCost,
  incomingUnitSchema,
  ADJUSTMENT_REASONS,
  ADJUSTMENT_REASON_LABELS,
  type AdjustmentReasonValue,
} from "./adjustments.service";
export {
  startStocktake,
  scanStocktake,
  removeStocktakeScan,
  setStocktakeCount,
  completeStocktake,
  cancelStocktake,
  type StocktakeScanResult,
} from "./stocktake.service";
export {
  listStocktakes,
  getStocktakeDetail,
  stocktakeWorkbook,
  type StocktakeListItem,
  type StocktakeDetail,
  type StocktakeStatusValue,
} from "./stocktake.queries";
export * from "./stocktake";
// Read side
export {
  getStockMatrix,
  listLowStock,
  searchUnits,
  findUnitByIdentifier,
  listAvailableUnits,
  getUnitDetail,
  listUnitCostChanges,
  listMovements,
  listAdjustments,
  type StockMatrix,
  type StockMatrixRow,
  type LowStockItem,
  type UnitListItem,
  type AvailableUnit,
  type UnitDetail,
  type UnitHistoryEvent,
  type UnitCostChange,
  type MovementListItem,
  type AdjustmentListItem,
} from "./inventory.queries";
// Pure helpers
export {
  normalizeIdentifier,
  isValidImei,
  identifierKey,
  normalizeGrade,
  parseBatteryHealth,
  parseIdentifierInput,
  parseIdentifierToken,
  UNIT_GRADES,
  type ParsedIdentifier,
  type UnitGrade,
} from "./imei";
export {
  canBeReacquired,
  canTransition,
  UNIT_STATUSES,
  UNIT_STATUS_LABELS,
  UNIT_TRANSITIONS,
  NOT_FOR_SALE,
  COST_CHANGEABLE,
  HOLD_REASONS,
  unitStatusText,
  type UnitStatus,
} from "./unit-state";
export { deliveryStillInStock, revaluedAverage } from "./costing";
