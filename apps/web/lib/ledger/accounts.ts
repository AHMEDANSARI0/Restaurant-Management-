/**
 * Phase 54 (M5a) — chart of accounts.
 *
 * Codes standard hain (1000 asset, 2000 liability, 3000 equity, 4000 income, 5000 expense)
 * taake owner kisi bhi accountant ko daybook de sake. Naye code sirf yahan jurein —
 * DB `ledger_accounts` inhi codes se seed hoti hai.
 */

export type AccountKind = "asset" | "liability" | "equity" | "income" | "expense";

export type LedgerAccount = { code: string; name: string; kind: AccountKind };

export const ACCOUNTS = {
  cash: { code: "1000", name: "Cash in drawer", kind: "asset" },
  bank: { code: "1010", name: "Bank / wallet", kind: "asset" },
  receivable: { code: "1100", name: "Udhaar (customer credit)", kind: "asset" },
  inventory: { code: "1200", name: "Stock on hand", kind: "asset" },
  payable: { code: "2000", name: "Supplier payable", kind: "liability" },
  taxPayable: { code: "2100", name: "Tax payable", kind: "liability" },
  tipsPayable: { code: "2200", name: "Tips payable to staff", kind: "liability" },
  giftCards: { code: "2300", name: "Gift cards / vouchers", kind: "liability" },
  equity: { code: "3000", name: "Owner equity", kind: "equity" },
  sales: { code: "4000", name: "Food and drink sales", kind: "income" },
  serviceIncome: { code: "4010", name: "Service charge", kind: "income" },
  deliveryIncome: { code: "4020", name: "Delivery charges", kind: "income" },
  discounts: { code: "4900", name: "Discounts given", kind: "expense" },
  refunds: { code: "4910", name: "Refunds and credit notes", kind: "expense" },
  costOfGoods: { code: "5000", name: "Cost of goods", kind: "expense" },
  expenses: { code: "5100", name: "Running expenses", kind: "expense" },
  rounding: { code: "5200", name: "Rounding gain / loss", kind: "expense" },
  wastage: { code: "5300", name: "Wastage", kind: "expense" },
} as const satisfies Record<string, LedgerAccount>;

export type AccountKey = keyof typeof ACCOUNTS;

export const CHART: LedgerAccount[] = Object.values(ACCOUNTS);

export function accountCode(key: AccountKey): string {
  return ACCOUNTS[key].code;
}
