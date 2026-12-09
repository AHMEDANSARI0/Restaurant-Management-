import { z } from "zod";

export const tenantSlugSchema = z
  .string()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9-]+$/, "Slug must be lowercase letters, numbers and hyphens");

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const pinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "PIN must be 4-6 digits");

export const pinLoginSchema = z.object({
  profileId: z.string().uuid(),
  pin: pinSchema,
  /** Multi-branch staff: kis branch par shift shuru karni hai (optional). */
  branchId: z.string().uuid().optional(),
});

export const branchSchema = z.object({
  name: z.string().min(1).max(100),
  timezone: z.string().min(1).max(60).default("Asia/Karachi"),
  businessDayCutoff: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Must be HH:MM (24h)")
    .default("05:00"),
  isActive: z.boolean().default(true),
});

/** Phase 15: campaign create form. */
export const campaignSchema = z.object({
  name: z.string().trim().min(2, "Name must be 2-120 characters").max(120),
  channel: z.enum(["whatsapp", "sms"]).default("whatsapp"),
  locale: z.enum(["en", "ur"]).default("en"),
  audience: z.enum(["all", "new", "repeat", "lapsed", "high_value"]).default("all"),
  onlyOptedIn: z.boolean().default(true),
  message: z.string().trim().min(1, "Message is required").max(1000),
  scheduledFor: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

/** Phase 12: notification settings form. */
export const notificationSettingsSchema = z.object({
  whatsappEnabled: z.boolean().default(false),
  smsEnabled: z.boolean().default(false),
  ownerWhatsapp: z.string().trim().max(200).default(""),
  managerWhatsapp: z.string().trim().max(200).default(""),
  ownerSms: z.string().trim().max(200).default(""),
  alertOnOrder: z.boolean().default(false),
  alertOnReady: z.boolean().default(false),
  alertOnLowStock: z.boolean().default(true),
  alertOnRefund: z.boolean().default(true),
  dailySummary: z.boolean().default(true),
  dailySummaryTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM")
    .default("23:00"),
  locale: z.enum(["en", "ur"]).default("en"),
});

/** Phase 13: branch create/edit form (multi-branch). */
export const branchInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,11}$/, "Code sirf A-Z, 0-9 aur - (2 se 12 characters)")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  city: z.string().trim().max(60).optional().or(z.literal("").transform(() => undefined)),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+() -]{7,20}$/, "Phone number theek nahi")
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

export const branchAssignSchema = z.object({
  branchId: z.string().uuid(),
  profileIds: z.array(z.string().uuid()).max(200).default([]),
});

export const profileSchema = z.object({
  fullName: z.string().min(1).max(100),
  phone: z.string().max(20).optional(),
  role: z.string().min(1).max(40),
  branchId: z.string().uuid().nullable().optional(),
  pin: pinSchema.optional(),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const settingValueSchema = z.unknown();

export const apiKeyNameSchema = z.string().min(1).max(80);

export const pairingCodeSchema = z
  .string()
  .regex(/^\d{6}$/, "Pairing code must be 6 digits");

export const phoneSchema = z
  .string()
  .regex(/^\+?[0-9]{10,15}$/, "Invalid phone number");

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("0092")) return "+92" + digits.slice(4);
  if (digits.startsWith("92") && digits.length === 12) return "+" + digits;
  if (digits.startsWith("03") && digits.length === 11) return "+92" + digits.slice(1);
  if (digits.startsWith("3") && digits.length === 10) return "+92" + digits;
  return digits;
}

export const paymentMethodSchema = z.enum(["cash", "card", "cod", "wallet_transfer"]);

/**
 * Phase 29 — item-wise split: ye payment kaunsi lines ka tha.
 * Khali chhoren to poora bill ka payment (jaisa pehle hota tha).
 */
export const paymentAllocationSchema = z.object({
  orderItemId: z.string().uuid(),
  quantityMilli: z.number().int().min(1).max(500_000),
  amountMinor: z.number().int().min(0).max(1_000_000_000),
});

export const recordPaymentSchema = z.object({
  orderId: z.string().uuid(),
  clientPaymentId: z.string().uuid(),
  methodCode: paymentMethodSchema,
  amountMinor: z.number().int().min(1).max(1_000_000_000),
  tenderedMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  reference: z.string().max(120).optional(),
  proofPath: z.string().max(300).optional(),
  shiftId: z.string().uuid().optional(),
  allocations: z.array(paymentAllocationSchema).max(200).optional(),
});

export const openShiftSchema = z.object({
  openingFloatMinor: z.number().int().min(0).max(100_000_000),
});

export const closeShiftSchema = z.object({
  shiftId: z.string().uuid(),
  countedMinor: z.number().int().min(0).max(100_000_000),
  notes: z.string().max(300).optional(),
});

export const dayCloseSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cashCountedMinor: z.number().int().min(0).max(1_000_000_000),
  cashExpectedMinor: z.number().int().min(0).max(1_000_000_000),
  notes: z.string().max(300).optional(),
});

export const refundRequestSchema = z.object({
  orderId: z.string().uuid(),
  clientRefundId: z.string().uuid(),
  amountMinor: z.number().int().min(1).max(1_000_000_000),
  methodCode: paymentMethodSchema,
  reason: z.string().min(3).max(300),
  paymentId: z.string().uuid().optional(),
  /** Phase 58 — manager ki ijazat (limit se zyada refund par). */
  overrideToken: z.string().min(10).max(64).optional(),
});
