# Semay Cloud Platform — Software Requirements Specification (SRS)

## 1. Introduction
**Semay** is an Ethiopian developer cloud platform for deploying web applications and backend services, provisioning managed databases and S3-compatible object storage, configuring custom domains, and managing ETB billing.

### 1.1 Scope & System Overview
- **Frontend Console (`apps/web`)**: Next.js App Router developer console (`http://localhost:3000`) with Light/Dark theme support.
- **Control Plane API (`apps/api`)**: NestJS REST API (`http://localhost:3001/api/v1`) backed by PostgreSQL + Prisma, Redis + BullMQ, MinIO (S3), Docker Engine, and Caddy reverse proxy.

---

## 2. Customer Features (Developer & Organization Users)

### 2.1 Identity, Authentication & Account Management
- **FR-C-01**: Users can register with email/password, verify email via OTP, and sign in with JWT cookies (`access_token`, `refresh_token`) or OAuth (Google, GitHub).
- **FR-C-02**: Users can update profile details, change passwords, and link/unlink OAuth providers in `/settings`.
- **FR-C-03**: Users can create and revoke scoped API keys (`smy_live_...`, SHA-256 hashed at rest) with granular scopes (`projects:read`, `projects:deploy`, `databases:read`, `storage:write`).
- **FR-C-04**: Users can permanently delete their own account (`DELETE /api/v1/auth/account`), revoking active refresh tokens and cascading owned data.

### 2.2 Application & Service Deployments
- **FR-C-05**: Users can create projects from Git repositories, validated ZIP archive uploads (`POST /api/v1/projects/:id/deploy-zip` / upload flow with Zip Slip and file-type/size checks), or starter templates (`/templates`), and configure encrypted environment variables, project tags (filter/add/edit/remove), and non-destructive project archiving/unarchiving.
- **FR-C-06**: Builds execute asynchronously via BullMQ workers with a hard 10-minute timeout, live log streaming, automatic production Dockerfile generation for Node.js, Python (FastAPI/Django/Flask), PHP (Laravel/PHP), Java (Spring Boot), Go, and .NET/ASP.NET Core (with custom build/start command overrides and custom Dockerfile support), and plain-English failure diagnostics (`failureReason`).
- **FR-C-07**: Users can trigger redeploys, roll back to previous builds, scale service replica counts manually with per-replica CPU/RAM limits, health checks, and Caddy round-robin load balancing, inspect runtime/build logs, and view container CPU/Memory metrics (`/monitoring`).

### 2.3 Managed Databases & Backups
- **FR-C-08**: Database instances (`DatabaseInstance` supporting `POSTGRES`, `MYSQL`, `MONGODB`, `REDIS`) belong to a workspace (`Organization`) rather than a single project, feature encrypted credentials, and can be attached to multiple projects within the same workspace (`POST /api/v1/databases/:id/attach`) for `DATABASE_URL` / `REDIS_URL` injection.
- **FR-C-09**: Users can start, stop, restart, and resize database CPU/memory limits, and configure IP whitelists.
- **FR-C-10**: Users can create on-demand database backups stored in MinIO (`semay-db-backups`) and restore a live database from any saved backup (`POST /api/v1/databases/:id/backups/:backupId/restore`).

### 2.4 Object Storage & Domains
- **FR-C-11**: Users can create S3-compatible storage buckets in MinIO, upload/download/delete objects, and generate presigned URLs (`/storage`).
- **FR-C-12**: Live deployments receive automatic subdomains (`<project>.localhost` / `<project>.<BASE_DOMAIN>`).
- **FR-C-13**: Users can attach custom domains, verify DNS (`CNAME` / `TXT`), and configure HTTP `301`/`302` domain redirects (`POST /api/v1/domains/:id/redirect`).

### 2.5 Teams, Billing & Notifications
- **FR-C-14**: Organization owners can invite members (`DEVELOPER`, `VIEWER`), update member roles, and revoke invitations (`/teams`).
- **FR-C-15**: Organizations have workspace-scoped usage tracking, plan limits, Chapa and Telebirr Direct ETB checkout integrations, subscription cancellation (`POST /api/v1/billing/cancel`), downloadable PDF/HTML invoices (`GET /api/v1/billing/invoices` and `GET /api/v1/billing/invoices/:id/download`), and automated `PAST_DUE` 3-day grace-period reconciliation before downgrading to Free (`/billing`).
- **FR-C-16**: Users receive deployment and platform alerts in `/notifications` and can inspect organization activity in `/audit-logs`.

---

## 3. Administrator Features (Platform & Organization Governance)
- **FR-A-01**: Organization `OWNER` role enforces privileged operations (billing, team role changes, key creation/revocation, destructive resource deletion) via `OrgRoleGuard`.
- **FR-A-02**: Platform administrators can inspect system health (`GET /api/v1/health`) covering PostgreSQL, Redis, MinIO, Docker, and Caddy availability.
- **FR-A-03**: Audit logging records sensitive actions (deployments, member changes, API key operations, billing events) with actor, timestamp, and resource metadata.
- **FR-A-04**: Startup recovery sweeps in `DeploymentsService` automatically reconcile orphaned `BUILDING` jobs older than 10 minutes to `FAILED` on API restart.

---

## 4. Infrastructure & Non-Functional Requirements
- **NFR-01 (Container Isolation)**: User applications and databases run in Docker containers on the `semay-apps` network with enforced CPU (`--cpus`) and memory (`--memory`) limits.
- **NFR-02 (Reverse Proxy & Routing)**: Caddy Admin API (`:2019`) dynamically registers reverse-proxy routes and `static_response` redirects on HTTP `:80`/`:8080` without downtime.
- **NFR-03 (Security)**: Passwords hashed with Argon2; API keys stored as SHA-256 hashes; database credentials and project secrets encrypted at rest via `EncryptionService`; auth endpoints protected by `AuthRateLimitGuard`.
- **NFR-04 (Reliability)**: BullMQ Redis queues decouple build execution from API HTTP workers; child processes and Docker build streams are aborted cleanly on timeout.
