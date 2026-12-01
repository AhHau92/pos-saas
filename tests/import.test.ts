import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CellError,
  IMPORT_TEMPLATES,
  mapSheet,
  parseCondition,
  parseIntCell,
  parseMoneyCell,
  parseProductType,
  templateNotes,
} from "../src/modules/imports/templates";

test("import: header row is found by name (any order, aliases, * and case ignored), empty rows skipped", () => {
  const rows = [
    ["My shop stock list"],
    ["Qty", "IMEI", "sku *", "Outlet", "Something else"],
    ["", "356789010000071", "IP15", "HQ", "x"],
    ["", "", "", "", ""],
    ["25", "", "CASE-1", "TPY", ""],
  ];
  const mapped = mapSheet(rows, IMPORT_TEMPLATES.STOCK);
  assert.deepEqual(mapped.missing, []);
  assert.deepEqual(mapped.ignored, ["Something else"]);
  assert.equal(mapped.records.length, 2);
  assert.deepEqual(mapped.records[0], {
    row: 3,
    values: { quantity: "", identifier: "356789010000071", sku: "IP15", outlet: "HQ" },
  });
  assert.equal(mapped.records[1].row, 5, "row numbers match Excel");
});

test("import: a leading apostrophe (Excel text mark) is ignored", () => {
  const mapped = mapSheet([["Name", "Phone"], ["Mei", "'+65 8000 0101"]], IMPORT_TEMPLATES.CUSTOMERS);
  assert.equal(mapped.records[0].values.phone, "+65 8000 0101");
});

test("import: missing required columns are reported", () => {
  const mapped = mapSheet([["Product name", "Brand"], ["iPhone", "Apple"]], IMPORT_TEMPLATES.PRODUCTS);
  assert.deepEqual(mapped.missing, ["Type", "Selling price"]);
  assert.deepEqual(mapSheet([["a", "b"]], IMPORT_TEMPLATES.CUSTOMERS).missing, ["Name", "Phone"]);
});

test("import: money cells (Excel float artifacts, $, commas) and whole numbers", () => {
  assert.equal(parseMoneyCell("1749.9000000000001", "Price"), 174990);
  assert.equal(parseMoneyCell("$1,749.90", "Price"), 174990);
  assert.equal(parseMoneyCell("S$ 25", "Price"), 2500);
  assert.equal(parseMoneyCell("0.30000000000000004", "Price"), 30);
  assert.equal(parseMoneyCell("", "Price"), null);
  assert.throws(() => parseMoneyCell("abc", "Price"), CellError);
  assert.throws(() => parseMoneyCell("-5", "Price"), CellError);
  assert.throws(() => parseMoneyCell("1.234", "Price"), /more than 2 decimals/);
  assert.equal(parseIntCell("3.0", "Qty", 1, 10), 3);
  assert.equal(parseIntCell("88%", "Battery", 0, 100), 88);
  assert.equal(parseIntCell("", "Qty", 1, 10), null);
  assert.throws(() => parseIntCell("2.5", "Qty", 1, 10), /whole number/);
  assert.throws(() => parseIntCell("0", "Qty", 1, 10), /between 1 and 10/);
});

test("import: product type and condition words", () => {
  assert.equal(parseProductType("Phone"), "SERIALIZED");
  assert.equal(parseProductType("IMEI / serial tracked"), "SERIALIZED");
  assert.equal(parseProductType("accessory"), "NON_SERIALIZED");
  assert.equal(parseProductType("Quantity (accessory)"), "NON_SERIALIZED");
  assert.equal(parseProductType("Service"), "SERVICE");
  assert.throws(() => parseProductType("Gadget"), /Phone, Accessory or Service/);
  assert.equal(parseCondition(""), "NEW");
  assert.equal(parseCondition("Second hand"), "USED");
  assert.equal(parseCondition("Refurb"), "REFURBISHED");
  assert.throws(() => parseCondition("Mint"), CellError);
});

test("import: template notes list every column and mark required ones", () => {
  const notes = templateNotes(IMPORT_TEMPLATES.PRODUCTS).join("\n");
  for (const c of IMPORT_TEMPLATES.PRODUCTS.columns) assert.ok(notes.includes(c.header));
  assert.match(notes, /Selling price \*/);
  assert.match(notes, /saves NOTHING until the whole file is correct/);
});
