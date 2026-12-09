/**
 * Client-safe exports of the sales module (no database code).
 * Client components import from "@/modules/sales/client", never from "@/modules/sales".
 */
export { priceLines, allocatePayments, refundAmountForLine, lineTax } from "./pricing";
export type { PricingLine, PricedLine, SaleTotals } from "./pricing";
export type { PosLookupResult, PosUnit } from "./pos-lookup";
export type { CustomerDTO } from "./customers.service";
export type { PaymentMethodDTO } from "./payment-methods.service";
export type { SaleDetail, SaleListItem, SaleStatusValue, LastSoldPrice } from "./sales.queries";
export { receiptTitle, receiptText, formatTaxRate, maskPhone, maskEmail, addressOneLine } from "./receipt";
export type { ReceiptData, ReceiptHeader, ReceiptOutlet } from "./receipt";
export type { ReceiptShare } from "./receipt.service";
export {
  SELLER_ID_TYPES,
  SELLER_ID_LABELS,
  TRADE_IN_CHECKS,
  maskIdNumber,
  missingRequiredChecks,
  tradeInTotal,
} from "./tradein";
export type { SellerIdType, TradeInChecklist, TradeInCheckKey } from "./tradein";
export type { TradeInDeviceLookup } from "./tradein.service";
export type { TradeInListItem, TradeInDetail } from "./tradein.queries";
export {
  CASH_IN_CATEGORIES,
  CASH_OUT_CATEGORIES,
  CASH_CATEGORY_LABELS,
  denominationsFor,
  denominationLabel,
  denominationTotal,
  expectedCash,
  differenceLabel,
  settlementDifference,
} from "./cash";
export type { CashTotals, CashMovementType, SettlementLine } from "./cash";
export type { CashCloseResult } from "./cash.service";
export type {
  CashDrawerState,
  OpenCashSession,
  CashMovementView,
  CashSessionListItem,
  CashSessionDetail,
  DrawerStatus,
  EndOfDayOutlet,
} from "./cash.queries";
export type { CustomerListItem, CustomerDetail } from "./customers.queries";
export {
  ORDER_STATUS_LABELS,
  ORDER_KIND_LABELS,
  ORDER_KIND_PLURAL,
  ORDER_KIND_PATHS,
  orderHref,
  depositTax,
  netDeposit,
  overdueDays,
  orderTotal,
  orderSummary,
  orderItemReady,
} from "./orders";
export type { OrderStatusValue, OrderKindValue, OrderItemValue } from "./orders";
export type { OrderListItem, OrderDetail, OrderItemView, PosOrder, PosOrderLine } from "./orders.queries";
export {
  REPAIR_STATUS_LABELS,
  REPAIR_ACTIVE,
  REPAIR_TRANSITIONS,
  REPAIR_CONDITION_CHECKS,
  REPAIR_CONDITION_VALUES,
  REPAIR_CONDITION_VALUE_LABELS,
  REPAIR_LINE_KIND_LABELS,
  canMoveRepair,
  repairTotals,
  repairMessage,
  daysSince,
} from "./repairs";
export type { RepairStatusValue, RepairCondition, RepairConditionKey, RepairConditionValue, RepairLineKindValue } from "./repairs";
export type { RepairListItem, RepairDetail, RepairLineView, PosRepair } from "./repairs.queries";
export * from "./invoices";
export * from "./warranty";
export type { ExchangeSaleView, ExchangeLine, UnitWarranty } from "./exchange.queries";
export type { CheckoutResult } from "./checkout.service";
export type { CompanyCustomer, InvoiceListItem, ReceivablesRow, StatementEntry, InvoiceInfo, CustomerPaymentDetail } from "./invoices.queries";
