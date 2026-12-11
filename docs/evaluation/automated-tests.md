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

## Results to report

Run both suites and put the summary in the testing chapter, for example:

| Suite | Tests | Passed | Failed |
| --- | --- | --- | --- |
| Server API | 18 | 18 | 0 |
| Website | 28 | 28 | 0 |
