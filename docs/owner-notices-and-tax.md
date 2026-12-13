# Owner app: notices and estimated tax

## Notices (violations)

- When the admin records a violation (admin web, store page, Violations), the
  server saves a notice for that store in `owner_notifications`. Resolving the
  violation saves a second notice ("Violation resolved"), once.
- The owner reads them in the owner app: the bell on the dashboard (with the
  unread count), Account > Notifications, or "Notifications" in the side menu
  on the web. Opening a notice marks it read, and the admin web then shows
  "Owner read the notice" with the time on that violation.
- A new notice pops up once per phone when the dashboard opens, when the app
  comes back to the front, and every 2 minutes while the dashboard is open.
- A store suspended for a violation can still read its notices; the suspended
  page has a "Read the notice from the team" button.
- Violations recorded before this change got a notice when the server
  started: open ones unread, resolved ones already read.

API (owner only, works while suspended):

| Call | What it does |
| --- | --- |
| `GET /api/notifications` | Notices, newest first, and `unreadCount` |
| `GET /api/notifications/unread-count` | Just the count, for the bell |
| `POST /api/notifications/:id/read` | Mark one read |
| `POST /api/notifications/read-all` | Mark all read |

### Not built: push notifications

The owner app has no push service (no Firebase Cloud Messaging), so a notice
only arrives while the app is open. Real push to a closed app would need a
Firebase project, the `firebase_messaging` package, the Android
`google-services.json`, a device-token table on the server, and the server
sending through FCM when a violation is recorded.

A store closed for a violation (termination) can't sign in to the owner app,
so it can't read the notice there.

## Estimated tax

- `GET /api/users/me/tax-summary?startDate=&endDate=` (owner only) gives the
  owner's own estimate. It uses the same function as the admin web's Tax tab
  (`storeTaxSummary` in `admin-reports.service.js`), so both show the same
  figures. Dates must be in one calendar year; the default is this month.
- Owner app: Account > Tax > Estimated tax. Periods: this month, last month,
  this quarter, this year. Shows the estimated tax, gross sales, taxable base,
  tax type and BIR form, how it is computed, sales this year so far, and any
  warning (such as passing the VAT threshold).
