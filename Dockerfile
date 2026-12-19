# Supply an immutable local image ID or repository digest, never a mutable tag.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}

WORKDIR /app

# Existing compiled imports use src/... aliases; resolve them to JavaScript.
ENV NODE_PATH=/app/dist

RUN corepack enable
RUN corepack prepare pnpm@10.25.0 --activate

COPY package.json pnpm-lock.yaml ./

RUN pnpm install --frozen-lockfile

COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src/ ./src/

RUN pnpm build

EXPOSE 3000

# Node must receive SIGTERM directly, without a pnpm parent process.
CMD ["node", "dist/src/main.js"]
