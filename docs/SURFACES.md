# Surface audit (generated)

Pages: 78 · API routes: 36

| Verdict | Pages |
|---|---|
| NO-TEST-EVIDENCE | 38 |
| READ-ONLY | 31 |
| SERVER-PROVEN | 9 |

| Route | Data (tables/rpc) | Write paths | API | Tests | Polling | Verdict |
|---|---|---|---|---|---|---|
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | lockPeriodAction, unlockPeriodAction, BASE, lockPeriodAction | /api/admin/accounting/ledger | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/audit/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/billing/plan | requestUpgradeAction, requestUpgradeAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | switchBranchAction, createBranchAction, updateBranchAction, assignMembersAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/campaigns/data | createCampaignAction, runCampaignAction, cancelCampaignAction, cancelCampaignAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveCreditNoteAction, voidCreditNoteAction, saveCreditNoteAction, voidCreditNoteAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | saveCustomerAction, pointsAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | — | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/offboarding | requestOffboardAction, requestOffboardAction | /api/admin/export/bundle | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:tenants, t:branches, t:day_closes, rpc:day_close_report, @/lib/supabase/admin, @/lib/i18n/server, @/lib/payments/tender | closeBusinessDayAction, closeBusinessDayAction | — | 30 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | assignRiderAction, setRunStatusAction, assignRiderAction, setRunStatusAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | removeZoneAction, saveZoneAction, removeZoneAction, saveZoneAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:discounts, rpc:discount_usage, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | toggleDiscountAction, createDiscountAction, createDiscountAction, toggleDiscountAction | — | 4 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | createExpenseAction, voidExpenseAction, createExpenseAction, voidExpenseAction | /api/admin/export | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | — | /api/admin/export | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveFiscalConfigAction, issueInvoiceAction, markSubmittedAction, issueInvoiceAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:import_batches, t:import_rows, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | commitImportAction, rollbackImportAction, commitImportAction, previewImportAction | /api/admin/import/errors | 1 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/data | handleInboxAction, handleInboxAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | recordMovementAction, finalizeCountAction, finalizeCountAction, recordMovementAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/khata | payAction, chargeAction, setLimitAction, writeoffAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/khata | — | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | saveLoyaltyConfigAction, saveLoyaltyConfigAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/billing/plan | removePhotoAction, savePhotoAction, removeVariantAction, saveVariantAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:tenants, @/lib/supabase/admin, @/lib/i18n/server, @/lib/menu/data | — | — | 24 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/notifications/settings | saveSettingsAction, sendTestAction, dispatchNowAction, retryAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/health | dismissOnboardingAction, dismissOnboardingAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/ordering | saveOrderingAction, saveOrderingAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/dashboard/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveBillAction, payBillAction, voidBillAction, payBillAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | confirmClaimAction, rejectClaimAction, reconcileClaimAction, confirmClaimAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | savePettyBoxAction, spendPettyAction, topupPettyAction, savePettyBoxAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | — | /api/admin/export | 0 | — | **READ-ONLY** |
| `/` | t:branches, t:orders, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | toggleOrderingAction, saveWelcomeAction, rotateTokenAction, rotateTokenAction | — | 59 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | runRecurringAction, saveRecurringAction, toggleRecurringAction, runRecurringAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:orders, t:refunds, t:payment_methods, rpc:order_paid_minor, rpc:order_refunded_minor, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | recordRefundAction, voidRefundAction, recordRefundAction, voidRefundAction | — | 54 | — | **SERVER-PROVEN** |
| `/` | rpc:sales_report, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | — | /api/admin/reports/export | 1 | — | **READ-ONLY** |
| `/` | t:orders, @/lib/i18n/server, @/lib/reports/access, @/lib/expenses/format | — | — | 53 | — | **READ-ONLY** |
| `/` | t:orders, t:profiles, @/lib/i18n/server, @/lib/reports/access, @/lib/expenses/format | — | — | 58 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | reservationStatusAction, waitlistStatusAction, addWaitlistAction, createReservationAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/data | moderateReviewAction, moderateReviewAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:tenants, t:settings_versions, @/lib/supabase/admin, @/lib/i18n/server | saveDraftAction, publishAction, rollbackAction, saveDraftAction | — | 24 | — | **SERVER-PROVEN** |
| `/` | t:tenants, t:profiles, t:branches, @/lib/supabase/admin, @/lib/i18n/server | createStaffAction, createStaffAction | — | 37 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/support | openTicketAction, replyTicketAction, openTicketAction, replyTicketAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | resolveServiceRequestAction, closeSessionAction, openSessionAction, updateTableAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | — | — | 0 | — | **READ-ONLY** |
| `/` | t:tenants, t:themes, @/lib/supabase/admin, @/lib/i18n/server | — | — | 27 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/reports/access, @/lib/tenant | publishPageAction, rollbackPageAction, resetDemoSiteAction, saveBrandingAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/auth-errors | loginAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | t:profiles, t:branch_members, t:branches, @/lib/i18n/server, @/lib/supabase/admin, @/lib/tenant | pinLoginAction | — | 25 | — | **SERVER-PROVEN** |
| `/` | @/lib/i18n/server, @/lib/platform/support | saveAnnouncementAction, saveAnnouncementAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/billing/invoices, @/lib/billing/plan | logDunningAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/platform/health | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/platform/data, @/lib/billing/plan | setTenantStatusAction, setTenantStatusAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/billing/plan | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/platform/data, @/lib/billing/plan | setPlanAction, generateInvoiceAction, payInvoiceAction, creditNoteAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/platform/support | replyTicketAction, setTicketStatusAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/session, @/lib/kds/data, @/lib/pos/settings | — | /api/auth/logout | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/session, @/lib/pos/menu | — | /api/auth/logout | 0 | — | **READ-ONLY** |
| `/` | @/lib/session, @/lib/print/load, @/lib/print/documents | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/session, @/lib/print/load, @/lib/print/documents | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/delivery/data, @/lib/inventory/format | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/session, @/lib/pos/settings, @/lib/payments/shift | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/session, @/lib/pos/menu | — | /api/auth/logout | 0 | — | **READ-ONLY** |
| `/` | @/lib/public/menu, @/lib/claims/data, @/lib/website/guest-actions | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/public/menu, @/lib/tables/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/tables/reservations-data, @/lib/tables/reservations | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/website/data, @/lib/website/marketing | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/website/cart-server, @/lib/inventory/format | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/website/cart-server | — | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/website/data, @/lib/website/marketing | — | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/` | @/lib/i18n/server, @/lib/public/menu, @/lib/claims/data | — | — | 0 | — | **READ-ONLY** |
| `/` | @/lib/i18n/server, @/lib/public/menu, @/lib/website/data | — | — | 0 | — | **READ-ONLY** |
| `/offline\` | @/lib/i18n/server | — | — | 0 | — | **READ-ONLY** |
| `/` | — | — | — | 0 | — | **READ-ONLY** |

## API routes and HTTP methods

| Route | Methods |
|---|---|
| `/api/admin\accounting\ledger\route.ts` | GET |
| `/api/admin\export\bundle\route.ts` | GET |
| `/api/admin\export\route.ts` | GET |
| `/api/admin\import\errors\route.ts` | GET |
| `/api/admin\import\parse\route.ts` | POST |
| `/api/admin\import\template\route.ts` | GET |
| `/api/admin\reports\export\route.ts` | GET |
| `/api/auth\logout\route.ts` | POST |
| `/api/campaigns\dispatch\route.ts` | GET, POST |
| `/api/health\route.ts` | GET |
| `/api/kds\courses\fire\route.ts` | POST |
| `/api/kds\orders\[id]\status\route.ts` | POST |
| `/api/kds\tickets\route.ts` | GET |
| `/api/menu\photo\route.ts` | POST |
| `/api/notifications\dispatch\route.ts` | POST, GET |
| `/api/pos\claims\route.ts` | GET, POST |
| `/api/pos\discounts\validate\route.ts` | POST |
| `/api/pos\orders\route.ts` | POST |
| `/api/pos\orders\[orderId]\items\route.ts` | GET |
| `/api/pos\payments\proof\route.ts` | POST |
| `/api/pos\payments\route.ts` | POST |
| `/api/pos\refunds\route.ts` | POST |
| `/api/pos\session\route.ts` | POST |
| `/api/pos\shifts\route.ts` | GET, POST |
| `/api/pos\tables\[tableId]\orders\route.ts` | GET |
| `/api/print\escpos\route.ts` | GET, POST |
| `/api/public\cart\route.ts` | GET, POST |
| `/api/public\cart\send\route.ts` | POST |
| `/api/public\claims\route.ts` | GET, POST |
| `/api/public\delivery-quote\route.ts` | POST |
| `/api/public\orders\route.ts` | POST |
| `/api/public\orders\[token]\route.ts` | GET |
| `/api/public\reservation\route.ts` | POST |
| `/api/public\session\route.ts` | GET, POST |
| `/api/rider\[token]\route.ts` | GET, POST |
| `/api/whatsapp\webhook\route.ts` | GET, POST |