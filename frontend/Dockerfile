FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS dependencies
WORKDIR /src
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit

FROM dependencies AS development
RUN sha256sum package.json package-lock.json >node_modules/.dev-manifests \
    && chown -R node:node node_modules
USER node

FROM dependencies AS build
COPY . .
ARG VITE_TAVUS_DEPLOYMENT_ID
RUN npm run build

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
RUN addgroup -S web && adduser -S -G web web && chown -R web:web /config /data
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist/ /srv/
USER web
EXPOSE 8080
