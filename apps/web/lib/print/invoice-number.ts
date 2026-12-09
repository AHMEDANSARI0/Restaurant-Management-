/**
 * Phase 59 — invoice number (pure).
 *
 * Fiscal invoice ka gapless number `fiscal_sequences` se aata hai (Phase 55);
 * magar PDF har order par banti hai — jin orders par fiscal number nahi bana,
 * unke liye ek **stable, dohraya na jane wala** number chahiye. Formula:
 *
 *   INV-<business date YYYYMMDD>-<order number 4 digits>
 *
 * Isse do faide: (1) number dobara kholne par wahi rehta hai, (2) business date
 * se pata chalta hai kis din ka bill hai — jo owner ke hisaab ke liye zaroori hai.
 */

export function invoiceNumberFor(businessDate: string, orderNumber: number): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
    ? businessDate.replace(/-/g, "")
    : new Date(businessDate).toISOString().slice(0, 10).replace(/-/g, "");

  const serial = Math.max(1, Math.trunc(orderNumber));
  return `INV-${date}-${serial.toString().padStart(4, "0")}`;
}

/** Invoice number se din nikalna (audit/CSV ke liye). */
export function businessDateFromInvoice(invoiceNumber: string): string | null {
  const match = /^INV-(\d{4})(\d{2})(\d{2})-\d+$/.exec(invoiceNumber);
  if (!match) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}
