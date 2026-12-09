# Surface audit (generated)

Pages: 95 · API routes: 67

| Verdict | Pages |
|---|---|
| FROZEN | 21 |
| NO-TEST-EVIDENCE | 6 |
| READ-ONLY | 39 |
| SERVER-PROVEN | 29 |

| Route | Data (tables/rpc) | Write paths | API | Tests | Polling | Verdict |
|---|---|---|---|---|---|---|
| `/admin/accounting` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | lockPeriodAction, unlockPeriodAction, BASE, lockPeriodAction | /api/admin/accounting/ledger | 1 | — | **SERVER-PROVEN** |
| `/admin/alerts` | @/lib/i18n/server, @/lib/reports/access, @/lib/modules/guard | — | — | 0 | — | **READ-ONLY** |
| `/admin/audit` | @/lib/i18n/server, @/lib/reports/access, @/lib/audit/data | — | — | 1 | — | **READ-ONLY** |
| `/admin/billing` | @/lib/i18n/server, @/lib/reports/access, @/lib/billing/plan | requestUpgradeAction, requestUpgradeAction | — | 2 | — | **FROZEN** |
| `/admin/branches` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | switchBranchAction, createBranchAction, updateBranchAction, assignMembersAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin/campaigns` | @/lib/i18n/server, @/lib/reports/access, @/lib/campaigns/data | createCampaignAction, runCampaignAction, cancelCampaignAction, cancelCampaignAction | — | 0 | — | **FROZEN** |
| `/admin/credit-notes` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveCreditNoteAction, voidCreditNoteAction, saveCreditNoteAction, voidCreditNoteAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/customers/[id]` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | saveCustomerAction, pointsAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin/customers` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | — | — | 1 | — | **SERVER-PROVEN** |
| `/admin/data` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/offboarding | requestOffboardAction, requestOffboardAction | /api/admin/export/bundle | 1 | — | **SERVER-PROVEN** |
| `/admin/day-close` | t:tenants, t:branches, t:day_closes, rpc:day_close_report, @/lib/supabase/admin, @/lib/i18n/server, @/lib/payments/tender | closeBusinessDayAction, closeBusinessDayAction | — | 36 | — | **SERVER-PROVEN** |
| `/admin/deals` | t:menu_items, @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | — | — | 25 | — | **READ-ONLY** |
| `/admin/delivery` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | assignRiderAction, setRunStatusAction, assignRiderAction, setRunStatusAction | — | 2 | — | **SERVER-PROVEN** |
| `/admin/delivery/zones` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | removeZoneAction, saveZoneAction, removeZoneAction, saveZoneAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/discounts` | t:discounts, rpc:discount_usage, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | toggleDiscountAction, createDiscountAction, createDiscountAction, toggleDiscountAction | — | 5 | — | **SERVER-PROVEN** |
| `/admin/expenses` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | createExpenseAction, voidExpenseAction, createExpenseAction, voidExpenseAction | /api/admin/export | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin/export` | @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | — | /api/admin/export | 2 | — | **READ-ONLY** |
| `/admin/fiscal-invoices` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveFiscalConfigAction, issueInvoiceAction, markSubmittedAction, issueInvoiceAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/gift-cards` | @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | — | — | 1 | — | **READ-ONLY** |
| `/admin/import` | t:import_batches, t:import_rows, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | commitImportAction, rollbackImportAction, commitImportAction, previewImportAction | /api/admin/import/errors | 2 | — | **SERVER-PROVEN** |
| `/admin/inbox` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/data | handleInboxAction, handleInboxAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/inventory` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | refreshAuto86Action, recordMovementAction, finalizeCountAction, finalizeCountAction | /api/admin/inventory/export | 1 | — | **SERVER-PROVEN** |
| `/admin/inventory/recipes` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | — | /api/admin/inventory/export | 0 | — | **READ-ONLY** |
| `/admin/inventory/reports` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | — | /api/admin/inventory/export | 1 | — | **READ-ONLY** |
| `/admin/inventory/wastage` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/data | recordWastageAction | /api/admin/inventory/export | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin/khata/[customerId]` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/khata | payAction, chargeAction, setLimitAction, writeoffAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/khata` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/khata | — | — | 1 | — | **SERVER-PROVEN** |
| `/admin/ledger` | @/lib/i18n/server, @/lib/reports/access, @/lib/ledger/data | — | — | 0 | — | **READ-ONLY** |
| `/admin/loyalty` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | saveLoyaltyConfigAction, saveLoyaltyConfigAction | — | 0 | — | **FROZEN** |
| `/admin/menu/[itemId]` | @/lib/i18n/server, @/lib/reports/access, @/lib/billing/plan | removePhotoAction, savePhotoAction, removeVariantAction, saveVariantAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/menu/branch-prices` | t:menu_items, t:branch_item_prices, @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | — | — | 25 | — | **READ-ONLY** |
| `/admin/menu` | t:tenants, @/lib/supabase/admin, @/lib/i18n/server, @/lib/menu/data | — | — | 31 | — | **SERVER-PROVEN** |
| `/admin/notifications` | @/lib/i18n/server, @/lib/reports/access, @/lib/notifications/settings | saveSettingsAction, sendTestAction, dispatchNowAction, retryAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin/onboarding` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/health | dismissOnboardingAction, dismissOnboardingAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/ordering` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/ordering | saveOrderingAction, saveOrderingAction | — | 0 | — | **NO-TEST-EVIDENCE** |
| `/admin` | @/lib/i18n/server, @/lib/reports/access, @/lib/dashboard/data | — | — | 37 | — | **READ-ONLY** |
| `/admin/payables` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | saveBillAction, payBillAction, voidBillAction, payBillAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/payment-claims` | @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | confirmClaimAction, rejectClaimAction, reconcileClaimAction, confirmClaimAction | — | 2 | — | **SERVER-PROVEN** |
| `/admin/petty-cash` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | savePettyBoxAction, spendPettyAction, topupPettyAction, savePettyBoxAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/pnl` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | — | /api/admin/export | 1 | — | **READ-ONLY** |
| `/admin/print` | @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | — | — | 1 | — | **READ-ONLY** |
| `/admin/qr` | t:branches, t:orders, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | toggleOrderingAction, saveWelcomeAction, rotateTokenAction, rotateTokenAction | — | 77 | — | **SERVER-PROVEN** |
| `/admin/qr/print` | @/lib/i18n/server, @/lib/reports/access | — | — | 1 | — | **READ-ONLY** |
| `/admin/recurring-expenses` | @/lib/i18n/server, @/lib/reports/access, @/lib/inventory/format | runRecurringAction, saveRecurringAction, toggleRecurringAction, runRecurringAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/refunds` | t:orders, t:refunds, t:payment_methods, rpc:order_paid_minor, rpc:order_refunded_minor, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | recordRefundAction, voidRefundAction, recordRefundAction, voidRefundAction | — | 69 | — | **SERVER-PROVEN** |
| `/admin/reports/library` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | — | /api/reports/export | 0 | — | **READ-ONLY** |
| `/admin/reports/live` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | — | — | 0 | — | **READ-ONLY** |
| `/admin/reports` | rpc:sales_report, @/lib/i18n/server, @/lib/supabase/admin, @/lib/reports/access | — | /api/admin/reports/export | 5 | — | **READ-ONLY** |
| `/admin/reports/tax` | t:orders, @/lib/i18n/server, @/lib/reports/access, @/lib/expenses/format | — | — | 68 | — | **READ-ONLY** |
| `/admin/reports/team` | t:orders, t:profiles, @/lib/i18n/server, @/lib/reports/access, @/lib/expenses/format | — | — | 75 | — | **READ-ONLY** |
| `/admin/reports/tips` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | — | — | 0 | — | **READ-ONLY** |
| `/admin/reports/xz` | @/lib/i18n/server, @/lib/reports/access, @/lib/reports/format | — | /api/reports/xz | 1 | — | **READ-ONLY** |
| `/admin/reservations` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | reservationStatusAction, waitlistStatusAction, addWaitlistAction, createReservationAction | — | 1 | — | **FROZEN** |
| `/admin/reviews` | @/lib/i18n/server, @/lib/reports/access, @/lib/website/data | moderateReviewAction, moderateReviewAction | — | 1 | — | **FROZEN** |
| `/admin/settings` | t:tenants, t:settings_versions, @/lib/supabase/admin, @/lib/i18n/server | saveDraftAction, publishAction, rollbackAction, saveDraftAction | — | 30 | — | **SERVER-PROVEN** |
| `/admin/settings/security` | t:security_events, t:profile_mfa, t:profiles, @/lib/i18n/server, @/lib/reports/access, @/lib/auth/actor | — | — | 20 | — | **READ-ONLY** |
| `/admin/staff` | t:tenants, t:profiles, t:branches, @/lib/supabase/admin, @/lib/i18n/server | createStaffAction, createStaffAction | — | 44 | — | **SERVER-PROVEN** |
| `/admin/summary` | @/lib/i18n/server, @/lib/reports/access, @/lib/crm/data | — | — | 0 | — | **READ-ONLY** |
| `/admin/support` | @/lib/i18n/server, @/lib/reports/access, @/lib/platform/support | openTicketAction, replyTicketAction, openTicketAction, replyTicketAction | — | 1 | — | **SERVER-PROVEN** |
| `/admin/tables` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | resolveServiceRequestAction, closeSessionAction, openSessionAction, updateTableAction | — | 3 | — | **SERVER-PROVEN** |
| `/admin/tables/qr` | @/lib/i18n/server, @/lib/reports/access, @/lib/tables/data | — | — | 2 | — | **READ-ONLY** |
| `/admin/theme` | t:tenants, t:themes, @/lib/supabase/admin, @/lib/i18n/server | — | — | 31 | — | **READ-ONLY** |
| `/admin/website` | @/lib/i18n/server, @/lib/reports/access, @/lib/tenant | publishPageAction, rollbackPageAction, resetDemoSiteAction, saveBrandingAction | — | 3 | — | **FROZEN** |
| `/login` | @/lib/auth-errors | loginAction | — | 11 | — | **SERVER-PROVEN** |
| `/pin` | t:profiles, t:branch_members, t:branches, @/lib/i18n/server, @/lib/supabase/admin, @/lib/tenant | pinLoginAction | — | 31 | — | **SERVER-PROVEN** |
| `/platform/announcements` | @/lib/i18n/server, @/lib/platform/support | saveAnnouncementAction, saveAnnouncementAction | — | 1 | — | **FROZEN** |
| `/platform/billing` | @/lib/i18n/server, @/lib/billing/invoices, @/lib/billing/plan | logDunningAction | — | 1 | — | **FROZEN** |
| `/platform/health` | @/lib/i18n/server, @/lib/platform/health | — | — | 1 | — | **FROZEN** |
| `/platform` | @/lib/i18n/server, @/lib/platform/data, @/lib/billing/plan | setTenantStatusAction, setTenantStatusAction | — | 12 | — | **FROZEN** |
| `/platform/plans` | @/lib/i18n/server, @/lib/billing/plan | — | — | 0 | — | **FROZEN** |
| `/platform/tenants/[id]` | @/lib/i18n/server, @/lib/platform/data, @/lib/billing/plan | setPlanAction, generateInvoiceAction, payInvoiceAction, creditNoteAction | — | 3 | — | **FROZEN** |
| `/platform/tickets` | @/lib/i18n/server, @/lib/platform/support | replyTicketAction, setTicketStatusAction | — | 1 | — | **FROZEN** |
| `/display/[token]` | @/lib/pos/display | — | — | 0 | — | **READ-ONLY** |
| `/kds` | @/lib/session, @/lib/kds/data, @/lib/pos/settings | — | /api/auth/logout | 0 | — | **READ-ONLY** |
| `/lock` | t:profiles, @/lib/session, @/lib/supabase/admin, @/lib/auth/security-settings | — | — | 56 | — | **READ-ONLY** |
| `/pos/history` | @/lib/session, @/lib/pos/settings, @/lib/pos/history | — | — | 0 | — | **READ-ONLY** |
| `/pos/offline` | @/lib/session, @/lib/i18n/server | — | — | 1 | — | **READ-ONLY** |
| `/pos` | @/lib/i18n/server, @/lib/session, @/lib/pos/menu | — | /api/auth/logout | 0 | — | **READ-ONLY** |
| `/print/invoice/[orderId]` | @/lib/session, @/lib/auth/actor, @/lib/reports/access | — | /api/invoices/$ | 0 | — | **READ-ONLY** |
| `/print/kot/[orderId]` | @/lib/session, @/lib/print/load, @/lib/print/documents | — | — | 0 | — | **READ-ONLY** |
| `/print/receipt/[orderId]` | @/lib/session, @/lib/print/load, @/lib/print/documents | — | — | 0 | — | **READ-ONLY** |
| `/rider/[token]` | @/lib/i18n/server, @/lib/delivery/data, @/lib/inventory/format | — | — | 1 | — | **READ-ONLY** |
| `/shift` | @/lib/session, @/lib/pos/settings, @/lib/payments/shift | — | — | 9 | — | **READ-ONLY** |
| `/waiter` | @/lib/i18n/server, @/lib/session, @/lib/pos/menu | — | /api/auth/logout | 19 | — | **READ-ONLY** |
| `/m/[token]/order/[orderToken]` | @/lib/public/menu, @/lib/claims/data, @/lib/website/guest-actions | — | — | 1 | — | **FROZEN** |
| `/m/[token]` | @/lib/i18n/server, @/lib/public/menu, @/lib/tables/data | — | — | 3 | — | **FROZEN** |
| `/r/[token]` | @/lib/i18n/server, @/lib/tables/reservations-data, @/lib/tables/reservations | — | — | 5 | — | **READ-ONLY** |
| `/site/[slug]/[page]` | @/lib/i18n/server, @/lib/website/data, @/lib/website/marketing | — | — | 0 | — | **FROZEN** |
| `/site/[slug]/order/[token]` | @/lib/i18n/server, @/lib/website/cart-server, @/lib/inventory/format | — | — | 3 | — | **FROZEN** |
| `/site/[slug]/order` | @/lib/i18n/server, @/lib/website/cart-server | — | — | 4 | — | **FROZEN** |
| `/site/[slug]` | @/lib/i18n/server, @/lib/website/data, @/lib/website/marketing | — | — | 4 | — | **FROZEN** |
| `/t/[token]/order/[orderToken]` | @/lib/i18n/server, @/lib/public/menu, @/lib/claims/data | — | — | 0 | — | **FROZEN** |
| `/t/[token]` | @/lib/i18n/server, @/lib/public/menu, @/lib/website/data | — | — | 1 | — | **FROZEN** |
| `/offline` | @/lib/i18n/server | — | — | 11 | — | **READ-ONLY** |
| `/` | — | — | — | 0 | — | **READ-ONLY** |

## API routes and HTTP methods

| Route | Methods |
|---|---|
| `/api/admin/accounting/ledger` | GET |
| `/api/admin/branch-prices` | POST |
| `/api/admin/deals` | POST |
| `/api/admin/export/bundle` | GET |
| `/api/admin/export` | GET |
| `/api/admin/giftcards` | POST |
| `/api/admin/import/errors` | GET |
| `/api/admin/import/parse` | POST |
| `/api/admin/import/template` | GET |
| `/api/admin/inventory/export` | GET |
| `/api/admin/print` | GET, POST |
| `/api/admin/reports/export` | GET |
| `/api/auth/logout` | POST |
| `/api/auth/touch` | GET, POST |
| `/api/auth/unlock` | POST |
| `/api/campaigns/dispatch` | GET, POST |
| `/api/health` | GET |
| `/api/invoices/[orderId]` | GET |
| `/api/kds/courses/fire` | POST |
| `/api/kds/health` | GET |
| `/api/kds/orders/[id]/priority` | POST |
| `/api/kds/orders/[id]/stage` | POST |
| `/api/kds/orders/[id]/status` | POST |
| `/api/kds/stream` | GET |
| `/api/kds/tickets` | GET |
| `/api/ledger/daybook` | GET |
| `/api/ledger/post` | POST |
| `/api/menu/photo` | POST |
| `/api/notifications/dispatch` | POST, GET |
| `/api/pos/claims` | GET, POST |
| `/api/pos/deals` | GET, POST |
| `/api/pos/discounts/validate` | POST |
| `/api/pos/display/[token]` | GET |
| `/api/pos/display` | GET |
| `/api/pos/drafts/[id]/actions` | POST |
| `/api/pos/drafts/[id]` | GET, PATCH, POST, DELETE |
| `/api/pos/drafts` | GET, POST |
| `/api/pos/giftcards` | GET, POST |
| `/api/pos/orders/[orderId]/items` | GET |
| `/api/pos/orders/[orderId]/round` | POST |
| `/api/pos/orders/history` | GET |
| `/api/pos/orders` | POST |
| `/api/pos/override` | POST |
| `/api/pos/payments/proof` | POST |
| `/api/pos/payments` | POST |
| `/api/pos/refunds` | POST |
| `/api/pos/session` | POST |
| `/api/pos/shifts` | GET, POST |
| `/api/pos/tables/[tableId]/orders` | GET |
| `/api/print/escpos` | GET, POST |
| `/api/public/cart` | GET, POST |
| `/api/public/cart/send` | POST |
| `/api/public/claims` | GET, POST |
| `/api/public/delivery-quote` | POST |
| `/api/public/orders/[token]` | GET |
| `/api/public/orders` | POST |
| `/api/public/reservation` | POST |
| `/api/public/session` | GET, POST |
| `/api/reports/export` | GET |
| `/api/reports/live` | GET |
| `/api/reports/tips` | GET |
| `/api/reports/xz` | GET |
| `/api/rider/[token]` | GET, POST |
| `/api/security/mfa` | GET, POST |
| `/api/security/settings` | GET, POST |
| `/api/site/otp` | POST |
| `/api/whatsapp/webhook` | GET, POST |