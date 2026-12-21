# Herramienta separada: no publica backend, endpoints, workers ni cron.
FROM node:22-alpine
WORKDIR /work
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && corepack prepare pnpm@10.25.0 --activate \
    && pnpm install --prod --frozen-lockfile --ignore-scripts
COPY dist ./dist
COPY migrations ./migrations
COPY scripts/v5-financiero-mysql ./scripts/v5-financiero-mysql
COPY SOURCE.json INPUTS.sha256 Dockerfile ./
ENV APP_ENV=test ERP_SOLO_LECTURA=true TIENDA_MANTENIMIENTO=true \
    WG_API_ACTIVA=false WG_DESPACHO_ACTIVO=false WG_LECTURAS_ACTIVAS=false
ENTRYPOINT ["node"]
