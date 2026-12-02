import { describe, it, expect } from "vitest";
import { applyMapping, guessMapping, missingRequired, parseCsv, toCsv } from "../../apps/web/lib/import/csv";
import { IMPORT_ENTITIES, entitySpec, templateCsv } from "../../apps/web/lib/import/entities";

describe("import — csv parsing", () => {
  it("parses a simple table", () => {
    const table = parseCsv("name,price\nBiryani,450\nChai,120");
    expect(table.headers).toEqual(["name", "price"]);
    expect(table.rows).toEqual([
      { name: "Biryani", price: "450" },
      { name: "Chai", price: "120" },
    ]);
  });

  it("handles quotes, commas and escaped quotes", () => {
    const table = parseCsv('name,note\n"Biryani, special","He said ""spicy"""');
    expect(table.rows[0]).toEqual({ name: "Biryani, special", note: 'He said "spicy"' });
  });

  it("handles CRLF and a BOM", () => {
    const table = parseCsv("\uFEFFname,category\r\nNaan,Bread\r\n");
    expect(table.headers).toEqual(["name", "category"]);
    expect(table.rows).toHaveLength(1);
  });

  it("drops blank lines and trims cells", () => {
    const table = parseCsv("name\n  Aloo  \n\n\nTikki\n");
    expect(table.rows).toEqual([{ name: "Aloo" }, { name: "Tikki" }]);
  });

  it("returns empty for empty input", () => {
    expect(parseCsv("")).toEqual({ headers: [], rows: [] });
  });

  it("round-trips through toCsv", () => {
    const csv = toCsv([{ name: "Biryani, special", price: 450 }], ["name", "price"]);
    expect(csv).toBe('name,price\r\n"Biryani, special",450');
    expect(parseCsv(csv).rows[0]).toEqual({ name: "Biryani, special", price: "450" });
  });
});

describe("import — column mapping", () => {
  const items = entitySpec("items")!;

  it("guesses mappings from aliases", () => {
    const mapping = guessMapping(["Item Name", "Category", "Rate", "SKU"], items.fields);
    expect(mapping).toEqual({ name: "Item Name", category: "Category", price: "Rate", sku: "SKU" });
  });

  it("ignores unknown columns", () => {
    const mapping = guessMapping(["foo", "bar"], items.fields);
    expect(mapping).toEqual({});
  });

  it("reports missing required fields", () => {
    expect(missingRequired({ name: "Item Name" }, items.fields)).toEqual(["Category", "Price (Rs)"]);
  });

  it("applies the mapping to rows", () => {
    const mapped = applyMapping(
      [{ "Item Name": "Zinger", Category: "Fast Food", Rate: "650" }],
      { name: "Item Name", category: "Category", price: "Rate" },
      items.fields,
    );
    expect(mapped[0]).toMatchObject({ name: "Zinger", category: "Fast Food", price: "650", sku: "" });
  });
});

describe("import — templates", () => {
  it("has templates for every entity", () => {
    for (const entity of IMPORT_ENTITIES) {
      const csv = templateCsv(entity.key);
      const table = parseCsv(csv);
      expect(table.headers).toEqual(entity.fields.map((field) => field.key));
      expect(table.rows.length).toBeGreaterThan(0);
    }
  });

  it("returns an empty string for unknown entities", () => {
    expect(templateCsv("orders")).toBe("");
  });
});
