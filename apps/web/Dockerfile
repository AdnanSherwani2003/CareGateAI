FROM node:24.14.0-bookworm-slim
WORKDIR /workspace
ENV PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
RUN npm install -g pnpm@11.25.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json
RUN --mount=type=cache,target=/workspace/.cache/pnpm-store pnpm install --frozen-lockfile --ignore-scripts --filter @caregate/web
COPY apps/web ./apps/web
COPY knowledge-base/practices.json ./knowledge-base/practices.json
RUN pnpm --filter @caregate/web build
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@caregate/web", "start"]
