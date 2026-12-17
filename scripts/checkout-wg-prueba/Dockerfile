# Imagen de herramientas de ensayo; no es un artefacto de despliegue del backend.
FROM node:22-alpine
WORKDIR /work
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && corepack prepare pnpm@10.25.0 --activate \
    && pnpm install --prod --frozen-lockfile --ignore-scripts
COPY dist ./dist
COPY scripts/checkout-wg-prueba/verify.cjs scripts/checkout-wg-prueba/reserva-unica.cjs ./scripts/checkout-wg-prueba/
ENTRYPOINT ["node", "scripts/checkout-wg-prueba/verify.cjs"]
