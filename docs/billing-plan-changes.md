# Plan changes in owner billing

![Preview](screenshots/billing-plan-change/plan-change-rules-preview.png)

## The rules

Prices: Pro ₱299 a month, Enterprise ₱999 a month (`sarisari-backend/src/config/plans.js`).

- **Upgrade (Pro to Enterprise):** the owner pays the full Enterprise price, even in the middle of a paid month. Enterprise starts on the day the admin confirms the payment and runs a full month from then. Days left on Pro are not refunded or credited.
- **Downgrade (Enterprise to Pro, or any plan to Free):** refused while the store uses more than the lower plan allows. The owner is told exactly what to reduce:
  - products (not deleted)
  - active user accounts, the owner included
  - active branches
- **An allowed downgrade** is paid the same way as an upgrade: the full price of the lower plan, starting on the day the admin confirms it. Days left on the higher plan are not refunded.

The check runs when the owner picks a plan (`GET /api/subscription/change-check?tier=pro`), when the payment is sent, and again when the admin confirms, in case the store added staff, products or branches in between. Moving straight to Free (`/subscription/cancel` with `immediate`, `/subscription/activate-free`) follows the same limits. An admin changing a store's plan by hand is not blocked.

## Payment purpose

Every payment an owner sends records what it is for, in `payment_submissions.purpose`, with the plan the store was on in `from_tier`:

| Purpose | When |
|---|---|
| New subscription | The store was on Free |
| Renewal | Same plan as now |
| Upgrade | A higher plan |
| Downgrade | A lower plan |

The admin web shows it on the Payments to confirm list, in the confirm and reject dialogs, and in a store's payment history. Confirmed payments also get it in their notes, e.g. "Upgrade from Pro to Enterprise. Submitted by the store owner".

Payments sent before this change get a best guess when the server starts: the store's last confirmed payment before it (within 30 days of that payment's period end) gives the plan it was on; none means a new subscription.
