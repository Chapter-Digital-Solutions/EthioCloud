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

### 4. Push database schema & generate Prisma client
```bash
npm --workspace=@ethiocloud/database run push
npm --workspace=@ethiocloud/database run generate
```

### 5. Start development servers
```bash
npm run dev
```

- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:3001/api/v1
- **MinIO Console**: http://localhost:9001
