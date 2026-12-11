# SariSari Pro — Commercial Website, Subscription Platform & Download Center

Complete customer-facing software product website, subscription checkout, customer account portal, and authorized Android APK download center for **SariSari Pro — Cashier** and **SariSari Pro — Owner**.

## Architecture

- **Authoritative Backend**: `sarisari-backend` (`/api/public/*`, `/api/auth/*`, `/api/checkout/*`, `/api/subscription/*`, `/api/releases/*`).
- **Website & Customer Portal (`sarisari-download-web`)**:
  - Server-rendered public marketing pages (`/`, `/product`, `/features`, `/pricing`, `/downloads`, `/changelog`, `/help`, `/faq`, `/contact`, `/legal/*`).
  - Auth & server-authoritative checkout (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/checkout`).
  - Authenticated Customer Portal (`/portal`, `/portal/subscription`, `/portal/billing`, `/portal/downloads`, `/portal/devices`, `/portal/settings`, `/portal/security`, `/portal/support`).
  - HttpOnly cookie BFF proxy (`/api/bff/*`) so JWT tokens stay out of browser `localStorage`.
  - HMAC-SHA256 signed APK download authorization (`DOWNLOAD_SIGNING_SECRET`).

## Running Locally

```powershell
cd sarisari-download-web
npm start
```

Open `http://localhost:3002`. Set `BACKEND_API_URL` if `sarisari-backend` runs on another host or port.

## Syncing Flutter APKs

```powershell
npm run sync-apks
```

## Migration & Rollback Strategy (Website-First Purchasing)

1. Deploy updated `sarisari-backend` (`ensurePlatformSchema()` safely migrates new tables/columns without altering existing active `tenants` or `subscription_payments`).
2. Deploy `sarisari-download-web` with matching `BACKEND_API_URL` and `DOWNLOAD_SIGNING_SECRET`.
3. Mobile apps default to `WEBSITE_FIRST_BILLING=true` (`--dart-define=WEB_PORTAL_URL=...`), directing plan upgrades, renewals, and new paid signups to the website while keeping read-only billing status & `/subscription` sync intact.
4. To roll back mobile apps to legacy in-app purchasing if needed, build with `--dart-define=WEBSITE_FIRST_BILLING=false`.

## Deploying on Railway

Create a service from this repository with **Root Directory** `sarisari-download-web`. It reads nothing outside this folder; when the backend is offline the pricing pages fall back to the backend's config files only if they happen to be present.

Variables for this website service:

| Variable | Value |
| --- | --- |
| `BACKEND_API_URL` | `https://sarisari-backend-production.up.railway.app` |
| `SITE_URL` | This service's public URL (used in the sitemap and robots.txt) |
| `DOWNLOAD_SIGNING_SECRET` | A long random string. **Must be the same value on the backend**, which signs the download tickets this site checks. |
| `OWNER_APK_URL`, `CASHIER_APK_URL` | Where the APK files are hosted (for example a GitHub Release asset). The site checks the ticket, then redirects to this URL. Leave unset to serve files from `public/downloads/`. |
| `NODE_ENV` | `production` |

Variables to add on the **backend** service:

| Variable | Value |
| --- | --- |
| `DOWNLOAD_SIGNING_SECRET` | Same value as above |
| `WEBSITE_URL` | This website's public URL, so reset links made in the admin Support page are full links |

The mobile apps open the website at `WEB_PORTAL_URL` (default `https://sarisari-download-web-production.up.railway.app`). If the service gets a different URL, build the apps with `--dart-define=WEB_PORTAL_URL=<url>`.

## Password resets

No email service is connected. When someone uses **Forgot password**, the request appears in the admin site under **Support** (topic *Password reset*). The admin clicks **Create reset link** and sends the one-time link to the owner by text, Messenger or email. The link expires after 24 hours and stops working once used. Contact-page messages and portal tickets land in the same inbox.

## Tests

```bash
npm test
```

Runs `tests/*.test.js` with Node's built-in test runner. It checks the signed download tickets, that every public page renders with the backend offline, that the portal and APK files stay locked, and that path tricks cannot read server files.
