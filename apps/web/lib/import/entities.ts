import { toCsv, type FieldSpec } from "./csv";

export type ImportEntity =
  | "categories"
  | "items"
  | "customers"
  | "suppliers"
  | "ingredients"
  | "opening_stock";

export type EntitySpec = {
  key: ImportEntity;
  label: string;
  description: string;
  fields: FieldSpec[];
  sample: Array<Record<string, string>>;
};

export const IMPORT_ENTITIES: EntitySpec[] = [
  {
    key: "categories",
    label: "Menu categories",
    description: "Biryani, BBQ, Drinks — menu ke group.",
    fields: [
      { key: "name", label: "Name", required: true, aliases: ["category", "category_name", "title"] },
      { key: "name_ur", label: "Urdu name", aliases: ["name_urdu", "urdu"] },
      { key: "sort_order", label: "Sort order", aliases: ["sort", "order", "position"] },
    ],
    sample: [
      { name: "Fast Food", name_ur: "", sort_order: "10" },
      { name: "Desserts", name_ur: "میٹھا", sort_order: "20" },
    ],
  },
  {
    key: "items",
    label: "Menu items",
    description: "Item ka naam, category (pehle se mojood), price.",
    fields: [
      { key: "name", label: "Name", required: true, aliases: ["item", "item_name", "product", "title"] },
      { key: "category", label: "Category", required: true, aliases: ["category_name", "group", "menu_category"] },
      { key: "price", label: "Price (Rs)", required: true, aliases: ["rate", "amount", "base_price", "selling_price"] },
      { key: "sku", label: "SKU", aliases: ["code", "item_code", "barcode"] },
      { key: "name_ur", label: "Urdu name", aliases: ["name_urdu", "urdu"] },
      { key: "is_weighed", label: "Sold by weight (yes/no)", aliases: ["weighed", "by_weight", "kg"] },
      { key: "sort_order", label: "Sort order", aliases: ["sort", "position"] },
    ],
    sample: [
      { name: "Zinger Burger", category: "Fast Food", price: "650", sku: "FF-001", name_ur: "", is_weighed: "no", sort_order: "1" },
      { name: "Chicken Wings (6 pcs)", category: "Fast Food", price: "480", sku: "FF-002", name_ur: "", is_weighed: "no", sort_order: "2" },
    ],
  },
  {
    key: "customers",
    label: "Customers",
    description: "Phone se dedupe hota hai; marketing consent bhi save hota hai.",
    fields: [
      { key: "phone", label: "Phone", required: true, aliases: ["mobile", "cell", "contact", "phone_number"] },
      { key: "name", label: "Name", aliases: ["customer", "customer_name", "full_name"] },
      { key: "email", label: "Email", aliases: ["mail", "email_address"] },
      { key: "opted_in", label: "Marketing opt-in (yes/no)", aliases: ["consent", "opt_in", "optin"] },
    ],
    sample: [
      { phone: "03001234567", name: "Ali Raza", email: "", opted_in: "yes" },
      { phone: "03219876543", name: "Sana Khan", email: "", opted_in: "no" },
    ],
  },
  {
    key: "suppliers",
    label: "Suppliers",
    description: "Purchase ke waqt supplier chunne ke liye.",
    fields: [
      { key: "name", label: "Name", required: true, aliases: ["supplier", "vendor", "party"] },
      { key: "phone", label: "Phone", aliases: ["mobile", "contact"] },
      { key: "address", label: "Address", aliases: ["location", "city"] },
    ],
    sample: [{ name: "Fresh Foods", phone: "+922112345678", address: "Saddar, Karachi" }],
  },
  {
    key: "ingredients",
    label: "Ingredients",
    description: "Unit g/ml/piece; cost per kg/L (Rs).",
    fields: [
      { key: "name", label: "Name", required: true, aliases: ["ingredient", "item"] },
      { key: "unit", label: "Unit (g/ml/piece)", required: true, aliases: ["uom", "measure"] },
      { key: "cost_per_unit", label: "Cost per kg/L (Rs)", aliases: ["cost", "rate", "price", "cost_per_kg"] },
      { key: "reorder_level", label: "Reorder level (kg/L/pcs)", aliases: ["min_stock", "reorder", "par_level"] },
    ],
    sample: [
      { name: "Cheese Slice", unit: "piece", cost_per_unit: "1200", reorder_level: "2" },
      { name: "Burger Bun", unit: "piece", cost_per_unit: "600", reorder_level: "3" },
    ],
  },
  {
    key: "opening_stock",
    label: "Opening stock",
    description: "Ingredient ka aaj ka stock (kg/L/pcs). Ledger mein 'opening' entry banti hai.",
    fields: [
      { key: "ingredient", label: "Ingredient", required: true, aliases: ["name", "item"] },
      { key: "quantity", label: "Quantity (kg/L/pcs)", required: true, aliases: ["qty", "stock", "opening"] },
      { key: "branch_id", label: "Branch ID (optional)", aliases: ["branch"] },
    ],
    sample: [
      { ingredient: "Basmati Rice", quantity: "10", branch_id: "" },
      { ingredient: "Cheese Slice", quantity: "50", branch_id: "" },
    ],
  },
];

export function entitySpec(key: string): EntitySpec | undefined {
  return IMPORT_ENTITIES.find((entity) => entity.key === key);
}

export function templateCsv(key: string): string {
  const spec = entitySpec(key);
  if (!spec) return "";
  const columns = spec.fields.map((field) => field.key);
  return toCsv(spec.sample, columns);
}

export function entityLabel(key: string): string {
  return entitySpec(key)?.label ?? key;
}
