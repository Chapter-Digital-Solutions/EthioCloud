# Semay

Semay is a developer-friendly Platform as a Service (PaaS) cloud platform built for Ethiopian and emerging-market developers, featuring localized ETB billing (Chapa / Telebirr), isolated Docker container deployments, managed databases, S3-compatible MinIO storage, and automated Caddy TLS routing.

## Architecture & Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 15, TypeScript, Tailwind CSS (Deep Obsidian & Emerald theme) |
| Backend API | NestJS, TypeScript, Passport JWT (`httpOnly` cookies) |
| Database | PostgreSQL + Prisma ORM |
| Cache & Build Queue | Redis + BullMQ (`concurrency: 2`, exponential retries) |
| Container Isolation | Docker Engine (`semay-net-<projectId>` bridge networks, non-root, `CapDrop: ALL`, `PidsLimit: 128`) |
| Reverse Proxy & TLS | Caddy (`*.semay.app` & custom domains with automatic HTTPS) |
| Object Storage | MinIO (S3-compatible buckets & automated DB backups) |
| Billing | Chapa ETB checkout & HMAC-SHA256 verified webhooks |
| Monorepo | Turborepo + npm workspaces |

## Project Structure

```
semay/
├── apps/
│   ├── web/        # Next.js 15 Console & Marketing UI
│   └── api/        # NestJS Control Plane & Docker AppRunner
├── packages/
│   └── database/   # Shared Prisma schema & client
├── docker-compose.yml
├── .env.example
├── turbo.json
└── package.json
```

## Getting Started

### Prerequisites
- Node.js v20+
- npm v10+
- Docker Desktop / Docker Engine

### 1. Install dependencies
```bash
npm install
```

### 2. Start infrastructure (PostgreSQL, Redis, MinIO, Caddy)
```bash
docker-compose up -d
```

### 3. Set up environment variables
Copy `.env.example` to `apps/api/.env` (and configure `apps/web/.env.local` if needed):
```bash
cp .env.example apps/api/.env
```

### 4. Apply database migrations & generate Prisma client
```bash
npx prisma migrate deploy --schema packages/database/prisma/schema.prisma
npx prisma generate --schema packages/database/prisma/schema.prisma
```
Production never auto-syncs schema at boot; migrations are committed under
`packages/database/prisma/migrations/`.

### 5. Start development servers
```bash
npm run dev
```

- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:3001/api/v1
- **MinIO Console**: http://localhost:9001

## What makes Semay different

Git-push deploys and Birr payments are table stakes in Ethiopia now. Semay's
edge is control and verifiable trust:

- **Birr Spend Guard** — the workspace OWNER sets a hard monthly ETB cap.
  At 80% the console warns; at the cap, paid checkout and new paid resources
  pause automatically (existing apps keep running). No wallet drain, no
  surprise bill, no USD card. `GET/PUT /api/v1/billing/spend-guard`.
- **Security users can verify** — masked secrets by role, readable audit
  logs, tenant-isolated containers/networks, 2FA with replay protection,
  hashed API keys with scopes/expiry, fail-closed billing webhooks.
- **Amharic/English console** for key flows, low-bandwidth-friendly landing.

## Status — read before inviting users

Semay is a single-server platform in active development. It makes **no
uptime or latency promise** yet. Before inviting real users, complete the
real-server proof in [docs/DEPLOYMENT-RUNBOOK.md](docs/DEPLOYMENT-RUNBOOK.md)
(Docker deploy, managed DB, MinIO, domain+TLS, live Chapa payment, off-host
backup restore). Pricing: Free 0 / Starter 450 / Pro 1,800 ETB per month.

> Naming: the product brand is **Semay**. "EthioCloud" is only this repo's
> name; an unrelated Ethiopian company already operates at ethiocloud.et.
