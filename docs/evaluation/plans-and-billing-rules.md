# Plans and billing rules

Source of truth: `sarisari-backend/src/config/plans.js` and
`sarisari-backend/src/config/policies.js`. The admin site shows the same
tables under **Rules & Plans**.

## Plans

| | Free | Pro | Enterprise |
| --- | --- | --- | --- |
| Price per month (VAT included) | ₱0 | ₱299 | ₱999 |
| Products | 50 | Unlimited | Unlimited |
| User accounts (owner included) | 1, the owner only | 5 | Unlimited |
| Branches | 1 | 3 | Unlimited |
| Report history | 30 days | 365 days | Unlimited |
| Photo scans per month (restock and Scan product) | — | 100 | Unlimited |
| Offline selling, sales sync, owner dashboard, expenses | ✓ | ✓ | ✓ |
| Staff accounts | | ✓ | ✓ |
| AI insights | | ✓ | ✓ |
| Priority support | | | ✓ |

Prices include 12% VAT: of ₱299, ₱266.96 is the net price and ₱32.04 is VAT.

## Late payment

Days are counted from the due date. The server applies these rules every hour,
and the admin can apply them at once with **Run now** on the Rules & Plans page.

| Rule | Days late | What happens |
| --- | --- | --- |
| B1 Monthly billing | on the due date | Billed monthly in advance; due the same day each month |
| B2 Grace period | 1 to 7 | Full access; the owner sees a reminder |
| B3 Suspension | 8 to 30 | Owner app, sales sync and AI insights are locked. The cashier app keeps recording sales offline, so no sale is lost. Paying reactivates the store at once |
| B4 Downgrade to Free | 31 or more | Plan becomes Free and the store works again on Free. Data is kept. Staff beyond the Free limit are paused; the owner is told the paid plan ended |

## User limit when the plan changes

When a store moves to a plan with fewer accounts, nobody is deleted. The
owner always keeps access. Among employees, the earliest-added active
accounts keep their seats and the rest are paused (`PLAN_USER_LIMIT`). The
owner app marks them **Paused** and the cashier app shows why. Upgrading again,
or deactivating someone, frees a seat immediately.

## Why payments are verified by hand

Owners pay by GCash, Maya or bank transfer and enter the reference number.
An administrator checks it against the GCash or bank record and confirms or
rejects it with a reason. Reasons for this design:

1. **What small stores already use.** Sari-sari store owners pay with GCash
   or over the counter. Card payments and merchant accounts are uncommon.
2. **No gateway fees or merchant approval.** An online gateway takes a fee
   per payment and needs a registered business account before it can go
   live. That is not practical for a student project or a ₱299 plan.
3. **Fraud control.** No plan unlocks until a person sees the money arrive.
   A reference number can be used only once, and only one payment per store
   can wait for review at a time.
4. **Paper trail.** Every confirmation records the amount, VAT, reference,
   who confirmed it and when. Rejections keep the reason the owner sees.
5. **Ready for automation.** The checkout already has a payment-gateway
   webhook (`/api/checkout/webhook/paymongo`, off until configured). A gateway can replace manual
   review later without changing the plans or billing rules.

Trade-off: activation waits for an admin. To limit the wait, pending payments
appear on the admin dashboard and the owner sees the status in the app and on
the website.
