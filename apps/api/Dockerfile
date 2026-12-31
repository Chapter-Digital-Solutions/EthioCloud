FROM node:20.18-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY packages/database/package*.json ./packages/database/
COPY apps/api/package*.json ./apps/api/

RUN npm ci

COPY packages/database ./packages/database
COPY apps/api ./apps/api

RUN npm --workspace=@ethiocloud/database run generate
RUN npm --workspace=apps/api run build

FROM node:20.18-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# docker-cli: tenant builds/containers via the host daemon socket.
# postgresql15-client: pg_dump/psql for platform backups (matches server).
# git: repository clones.
RUN apk add --no-cache docker-cli postgresql15-client git

COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/database ./packages/database
COPY --from=builder /app/apps/api/package*.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist

# Runs as root inside the container: it holds the host Docker socket
# (root-equivalent by design) and writes tenant build workspaces that
# build containers mount. Keep this host single-purpose.
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "require('net').connect(3001,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
