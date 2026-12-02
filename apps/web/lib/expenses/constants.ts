export type ExpenseCategoryKey =
  | "rent"
  | "utilities"
  | "salaries"
  | "gas"
  | "packaging"
  | "maintenance"
  | "marketing"
  | "transport"
  | "supplies"
  | "other";

export const EXPENSE_CATEGORIES: ReadonlyArray<{
  key: ExpenseCategoryKey;
  label: string;
  hint: string;
}> = [
  { key: "rent", label: "Kiraya (rent)", hint: "Dukan / floor ka mahana kiraya" },
  { key: "utilities", label: "Bijli / pani", hint: "K-Electric, WASA, internet" },
  { key: "salaries", label: "Tankha (salaries)", hint: "Staff ki tankha, daily wages" },
  { key: "gas", label: "Gas / cylinder", hint: "Sui gas, LPG cylinder" },
  { key: "packaging", label: "Packaging", hint: "Box, bag, tissue, cutlery" },
  { key: "maintenance", label: "Repair / maintenance", hint: "AC, fridge, chulha ki marammat" },
  { key: "marketing", label: "Marketing", hint: "Ads, banners, Facebook boost" },
  { key: "transport", label: "Transport", hint: "Delivery fuel, loading" },
  { key: "supplies", label: "Supplies", hint: "Safai, stationery, chhoti cheezein" },
  { key: "other", label: "Other", hint: "Jo upar ki kisi list mein nahi" },
];

export const PAID_VIA: ReadonlyArray<{ key: string; label: string }> = [
  { key: "cash", label: "Cash (galla)" },
  { key: "bank", label: "Bank transfer (IBFT)" },
  { key: "wallet", label: "JazzCash / Easypaisa" },
  { key: "other", label: "Other" },
];

export function categoryLabel(key: string): string {
  return EXPENSE_CATEGORIES.find((category) => category.key === key)?.label ?? key;
}

export function paidViaLabel(key: string): string {
  return PAID_VIA.find((item) => item.key === key)?.label ?? key;
}

export function isExpenseCategory(value: string): value is ExpenseCategoryKey {
  return EXPENSE_CATEGORIES.some((category) => category.key === value);
}
