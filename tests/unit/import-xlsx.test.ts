import { describe, expect, it } from "vitest";
import { MAX_XLSX_ROWS, XlsxError, parseSheetXml, rowsToCsv, xlsxToCsv } from "@/lib/import/xlsx";
import { buildXlsx, sheetXml } from "./xlsx-builder";
import { parseCsv } from "@/lib/import/csv";

const shared = (index: number) => `<c r="A1" t="s"><v>${index}</v></c>`;

describe("xlsxToCsv — Excel file ko CSV mein badalna", () => {
  it("shared strings, numbers aur header ko theek padhta hai", () => {
    const file = buildXlsx({
      sharedStrings: ["name", "category", "price", "Zinger Burger", "Fast Food"],
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`,
          `<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>650</v></c></row>`,
        ]),
      ],
    });

    const result = xlsxToCsv(file);
    const table = parseCsv(result.csv);

    expect(table.headers).toEqual(["name", "category", "price"]);
    expect(table.rows).toEqual([{ name: "Zinger Burger", category: "Fast Food", price: "650" }]);
    expect(result.rowCount).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.sheet).toBe("sheet1");
  });

  it("khali (skipped) columns ko gaps ki tarah bharti hai", () => {
    const file = buildXlsx({
      sharedStrings: ["a", "b", "c", "x", "z"],
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`,
          // B2 missing — Excel khali cell likhta hi nahi
          `<row r="2"><c r="A2" t="s"><v>3</v></c><c r="C2" t="s"><v>4</v></c></row>`,
        ]),
      ],
    });

    const table = parseCsv(xlsxToCsv(file).csv);
    expect(table.rows[0]).toEqual({ a: "x", b: "", c: "z" });
  });

  it("inline strings, boolean aur decimal numbers handle karta hai", () => {
    const file = buildXlsx({
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="inlineStr"><is><t>opted_in</t></is></c><c r="B1" t="inlineStr"><is><t>price</t></is></c></row>`,
          `<row r="2"><c r="A2" t="b"><v>1</v></c><c r="B2"><v>650.50</v></c></row>`,
          `<row r="3"><c r="A3" t="b"><v>0</v></c><c r="B3"><v>99</v></c></row>`,
        ]),
      ],
    });

    const table = parseCsv(xlsxToCsv(file).csv);
    expect(table.rows).toEqual([
      { opted_in: "TRUE", price: "650.5" },
      { opted_in: "FALSE", price: "99" },
    ]);
  });

  it("XML entities aur rich-text runs theek decode karta hai", () => {
    const file = buildXlsx({
      sharedStrings: ["Chicken &amp; Cheese", "Garlic<li/>Naan"],
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="inlineStr"><is><t>name</t></is></c></row>`,
          `<row r="2"><c r="A2" t="s"><v>0</v></c></row>`,
        ]),
      ],
    });

    expect(parseCsv(xlsxToCsv(file).csv).rows[0].name).toBe("Chicken & Cheese");
  });

  it("multi-sheet file mein PEHLI sheet padhta hai", () => {
    const file = buildXlsx({
      sharedStrings: ["name", "First", "Second"],
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="s"><v>0</v></c></row>`,
          `<row r="2"><c r="A2" t="s"><v>1</v></c></row>`,
        ]),
        sheetXml([
          `<row r="1"><c r="A1" t="s"><v>0</v></c></row>`,
          `<row r="2"><c r="A2" t="s"><v>2</v></c></row>`,
        ]),
      ],
    });

    expect(parseCsv(xlsxToCsv(file).csv).rows[0].name).toBe("First");
  });

  it("store (compression ke baghair) wali file bhi chalti hai", () => {
    const file = buildXlsx({
      store: true,
      sharedStrings: ["name", "Pizza"],
      sheets: [
        sheetXml([
          `<row r="1"><c r="A1" t="s"><v>0</v></c></row>`,
          `<row r="2"><c r="A2" t="s"><v>1</v></c></row>`,
        ]),
      ],
    });

    expect(parseCsv(xlsxToCsv(file).csv).rows[0].name).toBe("Pizza");
  });

  it("purani .xls file par saaf message deta hai", () => {
    const fakeXls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(200).fill(0)]);
    expect(() => xlsxToCsv(fakeXls)).toThrow(XlsxError);
    expect(() => xlsxToCsv(fakeXls)).toThrow(/\.xls/);
  });

  it("non-zip / kharab file reject karta hai", () => {
    expect(() => xlsxToCsv(new TextEncoder().encode("name,price\nPizza,650"))).toThrow(XlsxError);
    expect(() => xlsxToCsv(new Uint8Array())).toThrow(/khali/);
  });

  it("sirf header wali sheet par commit nahi hone deta", () => {
    const file = buildXlsx({
      sharedStrings: ["name", "price"],
      sheets: [sheetXml([`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>`])],
    });
    expect(() => xlsxToCsv(file)).toThrow(/sirf header/);
  });
});

describe("parseSheetXml / rowsToCsv", () => {
  it("maxRows par truncate karta hai", () => {
    const rows = Array.from({ length: 5 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c></row>`);
    const { grid, truncated } = parseSheetXml(sheetXml(rows), [], 2);
    expect(grid).toHaveLength(2);
    expect(truncated).toBe(true);
  });

  it("default limit MAX_XLSX_ROWS hai", () => {
    const rows = Array.from({ length: 10 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c></row>`);
    const { truncated } = parseSheetXml(sheetXml(rows), []);
    expect(truncated).toBe(false);
    expect(MAX_XLSX_ROWS).toBeGreaterThanOrEqual(2000);
  });

  it("CSV mein comma, quote aur newline escape karta hai", () => {
    const csv = rowsToCsv([
      ["name", "note"],
      ["Burger, large", 'he said "okay"'],
      ["Single", "line1\nline2"],
    ]);
    const table = parseCsv(csv);
    expect(table.rows).toEqual([
      { name: "Burger, large", note: 'he said "okay"' },
      { name: "Single", note: "line1\nline2" },
    ]);
  });
});
