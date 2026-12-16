# Roles and permissions

The server checks four store roles. Staff accounts count toward the store plan and belong to one branch. The owner can manage all branches. See the [system architecture](../system-architecture.md) for data flow and tenant boundaries.

| Default access | Owner | Manager | Cashier | Inventory Staff |
| --- | --- | --- | --- | --- |
| Application | Owner and POS | POS | POS | POS |
| Start a shift, sell, release products and issue receipts | Yes | Yes | Yes | No |
| Apply configured offers | Yes | Yes | By permission | No |
| Add or edit products and prices | Yes | Yes | No | Yes |
| Adjust stock and restock by photo where enabled | Yes | Yes | No | Yes |
| Reports and analytics | All branches | Own branch | Own sales today | No |
| Create cashiers and inventory staff, assign tasks | All branches | Own branch | No | No |
| Assign product and stock permissions to inventory staff | All branches | Own branch | No | No |
| Create managers, move staff and change roles | Yes | No | No | No |
| Set tax rules, promotions and receipt settings | Yes | No | No | No |
| Manage branches, billing and the activity log | Yes | No | No | No |

**Owner app** — Open Staff, select a person and choose Feature access. To convert an older cashier account with a custom stock position, sync pending work, end any shift and choose Change role. A position title alone does not grant access.

**Manager** — Open Account → Staff and assignments in the POS to add branch staff, assign tasks and adjust inventory permissions.

**Cashier** — Product availability remains visible for checkout. Product editing and stock adjustments stay disabled even when older account settings previously granted those permissions.

**Inventory Staff** — Use Products and Stock for maintenance, and Account → My tasks for assignments. To sell, the account must first be assigned a selling role.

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
