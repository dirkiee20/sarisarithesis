# Plan changes in owner billing: proposal

Status: proposal only. Nothing below is built yet.

![Preview](screenshots/billing-plan-change/plan-change-preview.png)

## How it works today

- Prices: Pro ₱299 a month, Enterprise ₱999 a month (`sarisari-backend/src/config/plans.js`).
- Change plan opens the same pay screen as a renewal and asks for the full monthly price of the new plan.
- When the admin confirms, `recordPayment` (`enforcement.service.js`) starts a new period **today** for a different plan, so the days already paid on the old plan are lost. Example: Pro paid Dec 1 to Jan 1, switching to Enterprise on Dec 13 costs ₱999 and the 19 paid Pro days disappear. Enterprise to Pro has the same problem: ₱299 more, and the unused Enterprise days are lost.

## Options

| | Upgrade (Pro to Enterprise) | Downgrade (Enterprise to Pro) |
|---|---|---|
| A. Recommended | Pay only the price difference for the days left. Switch on admin confirmation; due date stays the same. | Switch on the due date. Nothing to pay now; next bill is the Pro price. |
| B. Start next period | Switch on the due date, pay Enterprise from then. Simplest, but the owner waits. | Same as A. |
| C. Credit | Pay the full new price now; unused old days become credit on the next bill. | Switch now; unused Enterprise value becomes credit. Admin has to track balances by hand. |

Refunds are not offered in any option, since payments are manual (GCash, Maya, bank, cash).

## Recommended (A): how it would work

**Upgrade.** Amount = (new price − old price) × days left ÷ days in the current period, rounded to whole pesos. Pro to Enterprise on Dec 13 with Jan 1 due: ₱700 × 19 ÷ 31 = ₱429. The server computes it (a quote endpoint), the owner pays it, the submission is marked as an upgrade, and the admin sees "Upgrade Pro → Enterprise, ₱429 for 19 days" before confirming. On confirmation the tier changes and `next_due_date` does not move.

**Downgrade.** The owner picks Pro; the store gets a scheduled change (new `scheduled_tier` on `tenants`). It keeps Enterprise until the due date, the billing card says "Switches to Pro on Jan 1", the amount due shows ₱299, and the owner can cancel the switch. The renewal payment for Pro continues the same cycle. The admin does nothing extra. Staff over Pro's limit lose sign-in at the switch, like today's seat rules.

**Work involved.** Backend: quote endpoint, `kind` (renewal or upgrade) on payment submissions, proration in `recordPayment`, scheduled downgrade applied by the daily enforcement job, tests. Owner app: plans screen shows the amount today, upgrade pay screen, downgrade notice. Admin web: show the change type and prorated amount on payment submissions.
