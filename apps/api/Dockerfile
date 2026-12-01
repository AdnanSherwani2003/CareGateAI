FROM node:24.14.0-bookworm-slim
WORKDIR /workspace
ENV PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
RUN npm install -g pnpm@11.25.0
RUN apt-get update && apt-get install --no-install-recommends -y openssl && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY apps/api/package.json ./apps/api/package.json
RUN --mount=type=cache,target=/workspace/.cache/pnpm-store pnpm install --frozen-lockfile --ignore-scripts --filter @caregate/api...
COPY packages/contracts ./packages/contracts
COPY apps/api ./apps/api
COPY knowledge-base/practices.json ./knowledge-base/practices.json
COPY knowledge-base/index ./knowledge-base/index
COPY docs/openapi.json ./docs/openapi.json
RUN pnpm --filter @caregate/contracts build && pnpm --filter @caregate/api build
USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/main.js"]
