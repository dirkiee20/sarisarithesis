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
