# Roles and permissions

A store has exactly three kinds of accounts. The database only accepts these
three values (`users_role_check`), and the server checks the role on every
request, so hiding a button in an app is never the only protection.

| | Owner | Manager | Cashier |
| --- | --- | --- | --- |
| How the account is made | Registers the store | Added by the owner | Added by the owner |
| App they sign in to | Owner app | Cashier app | Cashier app |
| Accounts per store | 1 | Counts toward the plan's user limit | Counts toward the plan's user limit |
| Works in | Every branch (picks one) | One assigned branch | One assigned branch |

## What each role can do

| Action | Owner | Manager | Cashier |
| --- | :---: | :---: | :---: |
| Record sales, also offline | ✓ | ✓ | ✓ |
| Start and end own shift | ✓ | ✓ | ✓ |
| Record utang (credit) and payments | ✓ | ✓ | ✓ |
| Restock by photo (Pro and Enterprise) | ✓ | ✓ | ✓ |
| Scan product on Add product (Pro and Enterprise) | ✓ | ✓ | ✓ |
| Send daily sales summary | ✓ | ✓ | ✓ |
| Add a product or restock in the cashier app | ✓ | ✓ | ✓ |
| Edit products and adjust stock with a reason (owner tools) | ✓ | ✓ | |
| See stock history and receivables | ✓ | ✓ | |
| Branch reports, analytics, expenses | ✓ | ✓ | |
| See the staff list, force-close a shift | ✓ | ✓ | |
| Delete a product | ✓ | | |
| Add, edit or deactivate staff | ✓ | | |
| Open and edit branches | ✓ | | |
| Edit store details | ✓ | | |
| Buy or renew a plan, see payments and receipts | ✓ | | |

## Platform administrator

The administrator is not part of any store. They sign in only to the admin
website and can:

- see every store, its plan, users and reports
- confirm or reject payments sent by owners
- change a store's plan or status, record violations, delete a store
- answer support requests and create password reset links
- edit the plan matrix, billing rules and tax settings

## When a staff account stops working

| Situation | What the staff member sees |
| --- | --- |
| Owner deactivates the account | Cannot sign in |
| Free month ends | Store is paused (code `STORE_SUSPENDED`, reason `free_ended`). The owner sees only the payment screen; the Cashier app keeps selling offline but cannot sync until the store pays |
| Store is suspended for non-payment | Cashier app keeps recording sales offline; a red notice says sync is paused |
| Store drops to a plan with fewer accounts | The newest staff accounts are paused (code `PLAN_USER_LIMIT`); the earliest-added keep working |
| Branch is closed | Cannot sync until moved to an open branch |
