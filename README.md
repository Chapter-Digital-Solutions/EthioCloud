# EthioCloud

EthioCloud is a modern, developer-friendly Platform as a Service (PaaS) cloud platform targeting emerging markets with localized support, payment options, and a unified dashboard for deployments, databases, and storage.

## Tech Stack

| Layer      | Technology |
|------------|------------|
| Frontend   | Next.js 15, TypeScript, Tailwind CSS |
| Backend    | NestJS, TypeScript |
| Database   | PostgreSQL + Prisma ORM |
| Cache/Jobs | Redis + BullMQ |
| Storage    | MinIO (S3-compatible) |
| Monorepo   | Turborepo + npm workspaces |
| Container  | Docker + Docker Compose |

## Project Structure

```
ethiocloud/
├── apps/
│   ├── web/        # Next.js 15 Frontend
│   └── api/        # NestJS Backend
├── packages/
│   └── database/   # Shared Prisma schema & client
├── docker-compose.yml
├── turbo.json
└── package.json
```

## Getting Started

### Prerequisites
- Node.js v20+
- npm v10+
- Docker Desktop

### 1. Install dependencies
```bash
npm install
```

### 2. Start infrastructure (PostgreSQL, Redis, MinIO)
```bash
docker-compose up -d
```

### 3. Set up environment variables
Copy `.env.example` to `.env` in `apps/api/` and `packages/database/`
```bash
cp apps/api/.env.example apps/api/.env
```

### 4. Run database migrations
```bash
cd packages/database && npm run push
```

### 5. Start development servers
```bash
npm run dev
```

- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:3001
- **MinIO Console**: http://localhost:9001
