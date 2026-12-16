# RetailPro Cloud system architecture

![Three applications connect through store or administrator authentication to the Express API, PostgreSQL and AI services.](architecture.svg)

## Store and branch boundaries

Each business is a tenant. Store requests use a signed access token. The server loads the active account and its permissions from PostgreSQL, derives the tenant from the authenticated user and checks branch scope. Owners can select branches within their store. Staff use their assigned branch. A platform administrator signs in separately and uses administrative endpoints with their own access checks.

Products belong to the store catalog. Branch stock records determine where a product is carried, its quantity and any branch price. A catalog entry alone does not establish that another branch has inventory. The same manufacturer barcode can belong to different stores. Active products within one tenant cannot share a barcode.

## How a sale reaches the dashboard

1. The POS matches a scanned QR or linear barcode to a product. It checks checkout permission, the shift and selling device.
2. The register calculates discounts and VAT in centavos from the saved offer and product rules. Checkout rechecks the prices and eligibility before saving the sale, stock change and pending sync records together.
3. The register posts queued changes to `/api/live/push` and pulls branch updates from `/api/live/changes`. Offline devices receive updated permissions and offers when they reconnect. Cashier summaries go to `/api/summaries/cashier`.
4. The dashboard reads inventory, sales summaries and staff activity through authenticated APIs. Owners can review who made a change and when. Inventory staff sync stock through the live API without sending cashier summaries.

## Product recognition

Supported mobile builds can run a trained YOLO model through TensorFlow Lite on the device. Cloud photo recognition uses the configured provider through `/api/stock-recognition` when enabled. The category lookup at `/api/live/classify` sends the product name and allowed categories to OpenAI. Staff review the filled fields before saving. A manual category takes precedence. An existing product should be restocked, and a distinct variant needs its own identifier.

## Checkout configuration

In the Owner app, choose **Discounts & receipts** to enable a single offer per sale. Leave the barcode blank for a storewide promotion, or enter one product code. Buy 1 Take 1 gives one free unit per complete pair of the same item. For example, five units at ₱112 cost ₱336 after two free units.

For qualifying senior or PWD purchases, mark eligible products in the product form and verify the buyer’s ID at checkout. A qualifying VAT-inclusive item priced at ₱112 with 12% VAT has ₱12 VAT removed and a ₱20 discount, leaving ₱80 due. Regular items remain taxable. These settings cover the qualifying 20% benefit. Separate legal regimes such as capped basic-necessity discounts require independent eligibility and limit checks.

See [roles and permissions](evaluation/roles-and-permissions.md) for the access matrix. Rebuild the diagram with `dot -Tsvg docs/architecture.dot -o docs/architecture.svg`.
