# Builds the SariSari Pro Owner web app and serves it with nginx.
# Used by the Railway service for this app (Root Directory: /sarisari-owner-app).
# Local test:  docker build -t sarisari-owner-app-web . && docker run -p 8080:8080 sarisari-owner-app-web

FROM debian:bookworm-slim AS build

ARG FLUTTER_VERSION=3.50.3
# The live API and website. Set API_BASE_URL or WEB_PORTAL_URL as Railway
# variables on this service to point the build somewhere else.
ARG API_BASE_URL=https://sarisari-backend-production.up.railway.app/api
ARG WEB_PORTAL_URL=https://sarisari-download-web-production.up.railway.app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git unzip xz-utils \
 && rm -rf /var/lib/apt/lists/*

RUN git clone --depth 1 --branch "${FLUTTER_VERSION}" https://github.com/flutter/flutter.git /opt/flutter
ENV PATH="/opt/flutter/bin:${PATH}" \
    FLUTTER_SUPPRESS_ANALYTICS=true \
    PUB_CACHE=/opt/pub-cache
RUN flutter config --no-analytics --no-cli-animations \
 && flutter precache --web

WORKDIR /app
COPY pubspec.* ./
RUN flutter pub get

COPY . .
# --no-web-resources-cdn serves the Flutter engine from this site instead of
# Google's CDN, so the app still starts on networks that block that CDN.
RUN flutter build web --release --no-web-resources-cdn \
      --dart-define=API_BASE_URL="${API_BASE_URL}" \
      --dart-define=WEB_PORTAL_URL="${WEB_PORTAL_URL}"

FROM nginx:1.27-alpine
# nginx fills in ${PORT} from the environment when the container starts.
ENV PORT=8080
COPY web-deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/build/web /usr/share/nginx/html
EXPOSE 8080
