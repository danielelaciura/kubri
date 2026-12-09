# One image, two processes (spec §16.1): the command picks web or worker.
#
# Build from the REPOSITORY ROOT (the chatbot needs packages/contracts and the workspace lockfile):
#   docker build -f apps/chatbot/Dockerfile -t kubri-chatbot .
# Run:
#   web    -> docker run … kubri-chatbot web start
#   worker -> docker run … kubri-chatbot worker start --channel meta --nlu llm --translator llm
# Fly.io: see fly.toml and docs/deploy-fly.md.

# ---- build: every dependency, so Prisma's CLI can generate the client ----
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Manifests first, so a code change does not reinstall the dependencies.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/chatbot/package.json apps/chatbot/
# --ignore-scripts: the postinstall (prisma generate) needs the schema, copied below.
RUN pnpm install --frozen-lockfile --filter @kubri/chatbot... --ignore-scripts

COPY packages/contracts packages/contracts
COPY apps/chatbot apps/chatbot
# Prisma 7 with the pg driver adapter: no query engine binary, the client is TypeScript.
RUN cd apps/chatbot && DATABASE_URL= pnpm exec prisma generate

# ---- runtime: production dependencies only, plus the generated client ----
FROM node:22-slim AS runtime
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/chatbot/package.json apps/chatbot/
RUN pnpm install --frozen-lockfile --prod --filter @kubri/chatbot... --ignore-scripts \
  && rm -rf /pnpm/store

COPY packages/contracts packages/contracts
COPY apps/chatbot apps/chatbot
COPY --from=build /repo/apps/chatbot/src/generated apps/chatbot/src/generated

ENV NODE_ENV=production PORT=8080
WORKDIR /repo/apps/chatbot
USER node
EXPOSE 8080
# Node is started directly (no shell, no pnpm in between), so SIGTERM reaches the process
# and the worker can finish its jobs before the platform's kill timeout. tsx (a production
# dependency, D140) resolves the extensionless imports at run time.
ENTRYPOINT ["node", "--import", "tsx", "src/cli/main.ts"]
CMD ["worker", "start", "--channel", "meta", "--nlu", "llm", "--translator", "llm"]
