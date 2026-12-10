# Tahap 1: build aplikasi React
FROM node:22-alpine AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Tahap 2: Caddy menyajikan hasil build + meneruskan /api ke backend (lihat ../Caddyfile)
FROM caddy:2-alpine
COPY --from=build /web/dist /srv
