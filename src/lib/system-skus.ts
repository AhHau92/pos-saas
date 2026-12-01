/**
 * SKUs of products the system creates itself (Product.isSystem). Shared so that other modules (e.g. reports)
 * can recognise their sale lines without importing the module that owns them.
 */

/** Every repair job is sold at the POS as one line of this service product (sales module, repairs). */
export const REPAIR_SERVICE_SKU = "SVC-REPAIR";
