# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

ARG VITE_API_BASE_URL=/api/v1
ARG VITE_WS_BASE_URL=/ws
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_WS_BASE_URL=${VITE_WS_BASE_URL}

RUN npm run build

# Zero Node.js in production runtime — ultra-lightweight Caddy static SPA server (~15 MB RAM)
FROM caddy:2-alpine AS runtime
COPY --from=builder /app/dist /srv
RUN printf ':3000 {\n\troot * /srv\n\tencode zstd gzip\n\t@assets path /assets/*\n\theader @assets Cache-Control "public, max-age=31536000, immutable"\n\t@sw path /sw.js\n\theader @sw Cache-Control "no-cache, no-store, must-revalidate"\n\ttry_files {path} /index.html\n\tfile_server\n}\n' > /etc/caddy/Caddyfile

EXPOSE 3000
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
