# SariSari Pro — Website, Checkout & Download Center

Public storefront for **SariSari Pro — Cashier** and **SariSari Pro — Owner**: product pages, plan checkout and free APK downloads. There is no sign-in on the website. Customers manage their plan inside the Owner app.

## How buying works

1. The customer picks a plan on `/pricing` and creates a store account on `/register`.
2. Every new store starts **active on the Free plan, which lasts one month**. After that the store is paused until it pays for Pro or Enterprise (the owner app shows only the payment screen; the cashier app keeps selling offline).
3. Free sign-ups go to `/welcome`. Paid sign-ups go to `/checkout`, where they send a GCash, Maya or bank payment reference and a screenshot of the payment.
4. An admin confirms the payment in the admin site, and the store moves to the paid plan.
5. The customer downloads the apps from `/downloads` and signs in with the same email and password. Plan, due date and payment history show in the Owner app under **Account → Plan & Upgrade**.

Existing stores renew or upgrade inside the Owner app, which uses the same payment submission flow.

## Architecture

- **Backend**: `sarisari-backend` (`/api/public/*`, `/api/auth/*`, `/api/checkout/*`).
- **This website (`sarisari-download-web`)**:
  - Server-rendered public pages (`/`, `/product`, `/features`, `/pricing`, `/downloads`, `/changelog`, `/help`, `/faq`, `/contact`, `/legal/*`).
  - Sign-up and checkout (`/register`, `/checkout`, `/welcome`), plus `/forgot-password` and `/reset-password` for the app password.
  - A small proxy (`/api/bff/*`) for sign-up and checkout. Sign-up leaves a short-lived HttpOnly cookie so the checkout page can submit the payment; tokens never reach browser storage. Only `/api/bff/checkout/*` calls pass through to the backend.
  - Public APK downloads (`/downloads/sarisari-cashier.apk`, `/downloads/sarisari-owner.apk`). Old `/login` and `/portal` links redirect to `/downloads`.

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

## Deploying on Railway

Create a service from this repository with **Root Directory** `sarisari-download-web`. It reads nothing outside this folder; when the backend is offline the pricing pages fall back to the backend's config files only if they happen to be present.

Variables for this website service:

| Variable | Value |
| --- | --- |
| `BACKEND_API_URL` | `https://sarisari-backend-production.up.railway.app` |
| `SITE_URL` | This service's public URL (used in the sitemap and robots.txt) |
| `OWNER_APK_URL`, `CASHIER_APK_URL` | Where the APK files are hosted (for example a GitHub Release asset). The site redirects to this URL. Leave unset to serve files from `public/downloads/`. |
| `NODE_ENV` | `production` |

Variables to add on the **backend** service:

| Variable | Value |
| --- | --- |
| `WEBSITE_URL` | This website's public URL, so reset links made in the admin Support page are full links |

The mobile apps take payments themselves; they only link to the website for help pages (`WEB_PORTAL_URL`, default `https://sarisari-download-web-production.up.railway.app`).

## Password resets

No email service is connected. When someone uses **Forgot password**, the request appears in the admin site under **Support** (topic *Password reset*). The admin clicks **Create reset link** and sends the one-time link to the owner by text, Messenger or email. The link expires after 24 hours and stops working once used. Contact-page messages land in the same inbox.

## Tests

```bash
npm test
```

Runs `tests/*.test.js` with Node's built-in test runner. It checks that every public page renders with the backend offline, that old sign-in and portal links redirect, that only checkout calls reach the backend, that APK downloads need no sign-in, and that path tricks cannot read server files.
