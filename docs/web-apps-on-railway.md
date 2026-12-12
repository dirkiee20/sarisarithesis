# Cashier and owner web apps on Railway

Both Flutter apps also run in a browser. Each one is its own Railway service,
built from the app's `Dockerfile`: Railway runs `flutter build web` and serves
the result with nginx. The web versions are online only; they read and write
straight to the live API.

| App | Root directory | Config file |
| --- | --- | --- |
| Cashier (`sarisaristore`) | `/sarisaristore` | `/sarisaristore/railway.json` |
| Owner (`sarisari-owner-app`) | `/sarisari-owner-app` | `/sarisari-owner-app/railway.json` |

## Add a service (do this once for each app)

1. In the Railway project, choose **New**, then **GitHub Repo**, and pick
   `dirkiee20/sarisarithesis`.
2. Open the new service's **Settings**:
   - **Source, Root Directory:** the value from the table.
   - **Config-as-code, Railway Config File:** the value from the table.
     (Railway does not look for it inside the root directory on its own.)
   - **Service name:** for example `sarisari-cashier-web` or `sarisari-owner-web`.
3. **Settings, Networking:** choose **Generate Domain**. If Railway asks for a
   port, enter `8080`.
4. Wait for the first deploy (the Flutter build takes several minutes).

No variables are needed. The build points at
`https://sarisari-backend-production.up.railway.app/api`; to use another API,
set `API_BASE_URL` on the web service and redeploy.

## Let the API accept the web apps

On the **backend** service, set `CORS_ORIGINS` to the two web addresses,
separated by a comma, and keep any address that is already there:

```
CORS_ORIGINS=https://sarisari-cashier-web-production.up.railway.app,https://sarisari-owner-web-production.up.railway.app
```

Use the domains Railway actually generated. Only the listed sites can call the
API from a browser; the phone and Windows apps are not affected by this
setting.

## Check it

- `https://<web domain>/health` shows `ok`.
- The web address shows the sign-in page, and signing in with a store account
  opens the app. If sign-in fails with a network error, the address is
  missing from `CORS_ORIGINS` on the backend.

## Build it on your own computer

```
cd sarisaristore            # or sarisari-owner-app
docker build -t cashier-web .
docker run -p 8080:8080 cashier-web
```

Then open http://localhost:8080. The **Web Apps** GitHub workflow runs the
same build on every change to either app.
