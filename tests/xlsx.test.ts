import assert from "node:assert/strict";
import { test } from "node:test";
import { buildXlsx, readCsv, readSpreadsheet, readXlsx, safeText, SpreadsheetError } from "../src/lib/xlsx";

test("xlsx: written workbook reads back exactly (IMEI as text, money as numbers, formulas neutralised)", () => {
  const bytes = buildXlsx([
    {
      name: "Stock",
      columns: [{ header: "IMEI" }, { header: "Price", type: "money" }, { header: "Note" }],
      rows: [
        ["356789010000071", 1749.9, "A & B <c> \"q\""],
        ["0912", null, "=HYPERLINK(\"http://x\")"],
        ["", 0, "中文"],
      ],
      note: ["One row per device."],
    },
  ]);
  assert.equal(bytes[0], 0x50); // "PK" zip
  const sheets = readXlsx(bytes);
  assert.deepEqual(sheets.map((s) => s.name), ["Stock", "How to fill in"]);
  assert.deepEqual(sheets[0].rows, [
    ["IMEI", "Price", "Note"],
    ["356789010000071", "1749.9", "A & B <c> \"q\""],
    ["0912", "", "'=HYPERLINK(\"http://x\")"],
    ["", "0", "中文"],
  ]);
  assert.deepEqual(sheets[1].rows[1], ["One row per device."]);
});

test("csv: quotes, commas, CRLF, BOM; .xls is refused", () => {
  assert.deepEqual(readCsv('﻿a,b,"c,d"\r\n1,"say ""hi""",3\n'), [
    ["a", "b", "c,d"],
    ["1", 'say "hi"', "3"],
  ]);
  assert.deepEqual(readSpreadsheet(new TextEncoder().encode("x,y\n1,2"))[0].rows, [["x", "y"], ["1", "2"]]);
  assert.throws(() => readSpreadsheet(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])), SpreadsheetError);
  assert.throws(() => readXlsx(new TextEncoder().encode("PK not really a zip")), SpreadsheetError);
});

test("xlsx: formula guard leaves phone numbers and amounts alone", () => {
  assert.equal(safeText("+65 9123 4567"), "+65 9123 4567");
  assert.equal(safeText("-12.50"), "-12.50");
  assert.equal(safeText("(65) 9123-4567"), "(65) 9123-4567");
  assert.equal(safeText("=1+1"), "'=1+1");
  assert.equal(safeText("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(safeText("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(safeText("-2+3+cmd|' /C calc'!A0"), "'-2+3+cmd|' /C calc'!A0");
});

