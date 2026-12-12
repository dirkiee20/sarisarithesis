# Cashier and owner web apps on Railway

Both Flutter apps also run in a browser. Each one is its own Railway service,
built from the app's `Dockerfile`: Railway runs `flutter build web` and serves
the result with nginx. The web versions are online only; they read and write
straight to the live API.

| App | Root directory | Config file |
| --- | --- | --- |
| Cashier (`sarisaristore`) | `/sarisaristore` | `/sarisaristore/railway.json` |
| Owner (`sarisari-owner-app`) | `/sarisari-owner-app` | `/sarisari-owner-app/railway.json` |

## Live addresses

- Cashier: https://sarisari-cashier-web-production.up.railway.app
- Owner: https://sarisari-owner-web-production.up.railway.app

The download website links to both from the Download Center (`/downloads#web`)
and the home page. `CASHIER_WEB_URL` and `OWNER_WEB_URL` on the website service
move those links if the addresses change.

## Service settings

- **Root directory:** the value from the table. Railway builds from that
  folder's `Dockerfile`; there is no separate build or start command.
- **Railway config file:** the value from the table (Railway does not look for
  it inside the root directory on its own).
- **Port:** the container listens on `PORT` (8080 if unset). Health check: `/health`.
- **Variables:** none needed. The build points at
  `https://sarisari-backend-production.up.railway.app/api`; set `API_BASE_URL`
  on the web service to use another API.

## Let the API accept the web apps

The two addresses above are built into the backend's allowed browser origins
(`sarisari-backend/src/config/cors.js`). Any other site that calls the API from
a browser goes in `CORS_ORIGINS` on the backend service, as a comma-separated
list. The phone and Windows apps are not affected by either.

## Check it

- `https://<web domain>/health` shows `ok`.
- The web address shows the sign-in page, and signing in with a store account
  opens the app. If sign-in fails with a network error, the address is
  not one of the backend's allowed origins.

## Build it on your own computer

```
cd sarisaristore            # or sarisari-owner-app
docker build -t cashier-web .
docker run -p 8080:8080 cashier-web
```

Then open http://localhost:8080. The **Web Apps** GitHub workflow runs the
same build on every change to either app.
