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
| `billing.test.js` | Paying by GCash reference, admin confirm and reject, VAT, reused references, grace period, suspension, downgrade to Free, paying while suspended, staff cannot pay. |
| `support-and-reset.test.js` | Contact form and forgot-password requests reach the admin inbox. Reset links work once. Only admins can read the inbox. |

## Website (`sarisari-download-web/tests`)

No database needed.

```bash
cd sarisari-download-web
npm test
```

| File | What it proves |
| --- | --- |
| `download-ticket.test.js` | Download links are accepted only when signed with the right secret, for the right app, and not expired. Edited links are refused. |
| `pages.test.js` | Every public page loads, even with the server offline. The portal and APK files need a signed-in account or a signed link. Path tricks cannot read server files. |

## Results to report

Run both suites and put the summary in the testing chapter, for example:

| Suite | Tests | Passed | Failed |
| --- | --- | --- | --- |
| Server API | 18 | 18 | 0 |
| Website | 28 | 28 | 0 |
