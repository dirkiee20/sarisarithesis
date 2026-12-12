# Automated tests

The tests run the real server and website and check the rules over HTTP, the
same way the apps use them. They run on every push to `main` through GitHub
Actions (`.github/workflows/ci.yml`).

## Server (`sarisari-backend/tests`)

Needs a local PostgreSQL. The tests use a separate database,
`sarisari_test`, and create it if missing. They never touch the real data.

```bash
cd sarisari-backend
npm test
```

| File | What it proves |
| --- | --- |
| `roles-and-seats.test.js` | Only owner, manager and cashier roles exist. Free cannot add staff; Pro allows 5 accounts. A cashier cannot use owner actions. Dropping to Free pauses staff and keeps the owner; upgrading restores them. |
| `offline-sync.test.js` | Two phones selling the last item offline both keep their sale (stock −1, visible to the owner). A repeated upload is not counted twice. The same new product added on two phones becomes one product. |
| `billing.test.js` | Signing up for a paid plan starts on Free until paid (no free upgrade through the sign-up form), Free lasts one month then pauses the store until it pays, payment screenshots (images only, admin-only viewing), admin plan changes with paid-until and free-until dates, paying by GCash reference, admin confirm and reject, VAT, reused references, grace period, suspension, downgrade to Free, paying while suspended, staff cannot pay. |
| `photo-scan.test.js` | Scan product (Add product) and restock by photo, with the AI service replaced by a local stand-in: Free stores are refused, the answer is kept inside the store's own categories and products, a product the store already sells is flagged, a photo with no product says why, and both kinds of scan share the monthly limit. |
| `product-images.test.js` | Product pictures from the owner app: an owner sets, reads and removes a picture; only real JPG, PNG or WebP files under 2 MB are accepted; another store can neither see nor change it; cashiers can see it but not change it. |
| `support-and-reset.test.js` | Contact form and forgot-password requests reach the admin inbox. Reset links work once. Only admins can read the inbox. |

## Website (`sarisari-download-web/tests`)

No database needed.

```bash
cd sarisari-download-web
npm test
```

| File | What it proves |
| --- | --- |
| `pages.test.js` | Every public page loads, even with the server offline. Old sign-in and portal links redirect to Downloads, only checkout calls reach the server, APK downloads need no sign-in, and path tricks cannot read server files. |

## Cashier app (`sarisaristore/test`)

Widget tests with an in-memory database; no server needed. Not run by CI.

```bash
cd sarisaristore
flutter test test/cart_flow_test.dart
```

| File | What it proves |
| --- | --- |
| `cart_flow_test.dart` | Selling from Products: swipe right or tap adds one to the cart, swipe left takes one out, the cart never goes above the stock, out-of-stock items are refused, the cart bar shows the count and total. Checkout with Cash and "Exact amount" records one sale and lowers the stock. Utang (Credit) needs no payment amount. Items removed at checkout leave the cart. A product sent straight to checkout opens a one-product sale. |

## Owner app (`sarisari-owner-app/test`)

Widget tests; no server needed. Not run by CI.

```bash
cd sarisari-owner-app
flutter test test/product_photo_and_scan_test.dart
```

| File | What it proves |
| --- | --- |
| `product_photo_and_scan_test.dart` | Add product has a photo picker: a picked photo shows and can be removed, and pictures are shrunk to a small JPG. Scan product uses the store's trained model on the phone when one is bundled (no server call), puts a product the store doesn't sell yet first, names one it already sells as saved, and fills the form. The scan photo becomes the product picture. When the model finds nothing it asks the server; without a model the server is used. |

## Results to report

Run both suites and put the summary in the testing chapter, for example:

| Suite | Tests | Passed | Failed |
| --- | --- | --- | --- |
| Server API | 18 | 18 | 0 |
| Website | 28 | 28 | 0 |
