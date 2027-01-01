# Semay — Two-Person Task Split (Detailed)

This document turns the balanced 50/50 split into exact tasks.
Each person owns pages, APIs, services, database tables and tests.
Unassigned modules are assigned at the end of this document.

API routes below are under `/api/v1` unless noted.
Tables are in `packages/database/prisma/schema.prisma`.
Tests are in `apps/api/src/**/*.spec.ts` unless noted.
Run tests with `npm test` in `apps/api`.
Run E2E with the Playwright command in `apps/web`.

---

## Person 1 — Application Build, Edge Routing & Observability

**Scope:** code import, build, deploy, runtime logs, rollback, domains/TLS, firewall, edge cache, telemetry, traces, toggles, compute, pipelines, network/media, copilot.

### Frontend pages (`apps/web/app`)

| Page | What it covers |
|---|---|
| `/` (console home parts), `/dashboard` | Overview cards for projects, deployments, resources |
| `/projects` | Project list, active and archived tabs |
| `/new` | GitHub import, ZIP upload, starter templates |
| `/templates` | Template list and deploy link |
| `/projects/[id]` | Project workspace: Overview, Deployments, Runtime Logs, Analytics, Speed Insights, Firewall, Env Vars, Domains, Settings |
| `/deployments` | Global deployment feed, rollback, redeploy, cancel, logs |
| `/domains` | Add and verify domains, TLS status, sync, redirects |
| `/monitoring` | Container metrics and project health |
| `/traces` (assigned) | Request trace list and sample trace |
| `/edge-cache` (assigned) | Cache stats and purge |
| `/toggles` (assigned) | Feature toggles CRUD and evaluate URL |
| `/compute` (assigned) | Cloud pods, persistent volumes, background workers |
| `/pipelines` (assigned) | Durable pipelines list, run, retry, delete |
| `/network` (assigned) | Private link config and media domain rules |
| `/copilot` (assigned) | AI diagnostics for deployments |

### API endpoints

**Projects and build** (`projects.controller.ts`, `project-insights.controller.ts`, `telemetry.controller.ts`)
- `POST /projects`, `POST /projects/detect-archive`, `POST /projects/deploy-archive`
- `GET /projects`, `GET /projects/archived`, `GET /projects/tags`
- `GET /projects/metrics/overview`, `GET /projects/metrics/summary`, `GET /projects/metrics/logs`
- `GET /projects/:id`, `PATCH /projects/:id`, `POST /projects/:id/stop|start|restart`
- `GET /projects/:id/analytics`, `POST /projects/:id/analytics/test-event`
- `GET /projects/:id/speed-insights`, `GET /projects/:id/runtime-logs`
- `GET /projects/:id/firewall`, `PUT /projects/:id/firewall`
- `POST /telemetry/pageview`, `POST /telemetry/vitals`

**Deployments** (`deployments.controller.ts`)
- `GET /deployments`
- `POST /deployments/project/:projectId`, `POST /deployments/project/:projectId/archive`
- `POST /deployments/:id/rollback|redeploy|cancel|restart`
- `GET /deployments/:id`, `GET /deployments/:id/logs`
- WebSocket gateway for live build logs (socket.io)

**GitHub** (`github.controller.ts`)
- `GET /github/repositories`, `GET /github/branches`, `GET /github/detect-framework`
- `POST /github/webhook` (auto deploy trigger)

**Domains** (`domains.controller.ts`)
- `GET /domains`, `GET /domains/tls-status`, `GET /domains/project/:projectId`
- `POST /domains/project/:projectId`
- `POST /domains/:id/verify|sync|redirect`
- `DELETE /domains/:id/redirect`, `DELETE /domains/:id`

**Traces** (`platform.controller.ts`, assigned)
- `GET /platform/traces`, `POST /platform/traces/sample`

**Edge cache** (`platform.controller.ts`, assigned)
- `GET /platform/edge-cache`, `POST /platform/edge-cache/purge`

**Feature toggles** (`platform.controller.ts`, `public-toggles.controller.ts`, `telemetry.controller.ts`, assigned)
- `GET /platform/toggles`, `GET /platform/toggles/evaluate`
- `POST /platform/toggles`, `PATCH /platform/toggles/:id`, `DELETE /platform/toggles/:id`
- `GET /public/toggles/:projectId` (public, no login)
- `GET /telemetry/toggles/:projectId`

**Compute** (`platform.controller.ts`, assigned)
- `GET /platform/compute`
- `POST /platform/compute/pods`, `POST /platform/compute/volumes`, `POST /platform/compute/workers`
- `POST /platform/compute/volumes/:id/attach|detach`
- `GET /platform/compute/pods/:id/logs`, `POST /platform/compute/pods/:id/exec|extend`
- `GET /platform/compute/workers/:id/logs`, `POST /platform/compute/workers/:id/restart`
- `GET /platform/compute/volumes/:id/files`
- `DELETE /platform/compute/:kind/:id`

**Pipelines** (`platform.controller.ts`, assigned)
- `GET /platform/pipelines`, `POST /platform/pipelines`
- `POST /platform/pipelines/:id/retry`, `DELETE /platform/pipelines/:id`

**Network and media** (`platform.controller.ts`, assigned)
- `GET /platform/network-media`
- `POST /platform/network-media/private-link`
- `POST /platform/network-media/media-domain`
- `DELETE /platform/network-media/media-domain/:id`
- `POST /platform/network-media/media-domain/:id/optimize`

**Copilot** (`platform.controller.ts`, assigned)
- `GET /platform/copilot`, `POST /platform/copilot/diagnose`

**Root** (`app.controller.ts`, shared)
- `GET /`, `GET /health`, `GET /announcements/active`, `POST /contact`

### Backend services and modules

| File | Role |
|---|---|
| `apps/api/src/projects/projects.service.ts`, `project-insights.service.ts` | Project CRUD, metrics, analytics, firewall |
| `apps/api/src/deployments/deployments.service.ts` | Deploy queue, zero-downtime swap, rollback, redeploy, cancel, restart |
| `apps/api/src/deployments/app-runner.service.ts` | Docker build and hardened container run |
| `apps/api/src/deployments/archive.service.ts` | ZIP archive unpack and project detect |
| `apps/api/src/deployments/deployments.gateway.ts` | WebSocket live build and runtime logs |
| `apps/api/src/github/github.service.ts` | GitHub OAuth repo list, branches, webhook |
| `apps/api/src/domains/domains.service.ts` | Domain verify (DNS CNAME/TXT), TLS sync, redirect |
| `apps/api/src/domains/proxy.service.ts` | Caddy Admin API dynamic routes |
| `apps/api/src/platform/platform.service.ts` (traces, edge cache, toggles, compute, pipelines, network/media, copilot parts) | Runtime functions for assigned modules |
| `apps/api/src/platform/edge-cache.service.ts` | Edge cache stats and purge |
| `apps/api/src/platform/gemini-client.util.ts`, `repo-workspace.util.ts` | Copilot helpers |

### Database tables

`Project`, `Deployment`, `EnvironmentVariable`, `CustomDomain`, `ContainerMetric`, `ProjectPageView`, `ProjectWebVital`, `ProjectFirewallConfig`,
plus assigned: `RequestTrace`, `FeatureToggle`, `CloudPod`, `PersistentVolume`, `BackgroundWorker`, `DurablePipeline`, `PrivateLinkConfig`, `MediaDomainRule`.

### Tests

- `deployments/app-runner.security.spec.ts`
- `deployments/archive.service.spec.ts`
- `deployments/deployment-reliability.spec.ts`
- `deployments/deployments.gateway.spec.ts`
- `deployments/runtime-builder.spec.ts`
- `projects/projects.service.spec.ts`
- `projects/project-enhancements.spec.ts`
- `domains/domains.service.spec.ts`
- `github/github-pr-preview.spec.ts`
- `common/guards/deploy-rate-limit.spec.ts`
- `platform/platform.service.spec.ts` and `platform/platform-choice-b.spec.ts` — split these by feature. Person 1 keeps the trace, toggle, compute, pipeline, edge cache, network/media and copilot cases.

### Shared with Person 2 (use, do not rewrite)

- `OrgRoleGuard` — Person 2 writes it. Person 1 applies it on deploy, env var, domain, compute, pipeline and toggle routes.
- `EncryptionService` — used for encrypted env var values and secrets.
- `AuditLog` — call it on deploy, domain, env var and toggle changes.
- `EmailService` — used by pipeline notify step.

### Defense story

"I built the deployment and edge delivery pipeline: code from GitHub into isolated Docker containers, custom domains with SSL, edge firewall and cache rules through Caddy, live build and runtime logs, telemetry and traces, plus the runtime extras (pods, volumes, workers, pipelines, toggles)."

---

## Person 2 — Managed Data Infrastructure, Security & Workspace Operations

**Scope:** auth and sessions, OAuth, 2FA, RBAC, API keys, organizations/teams, databases, storage, billing and quotas, admin, security center, checks, model router, support, announcements, system settings.

### Frontend pages (`apps/web/app`)

| Page | What it covers |
|---|---|
| `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` | Auth flow, OAuth buttons, 2FA login step |
| `/invite/accept` | Accept workspace invitation |
| `/databases`, `/databases/new`, `/databases/[id]` | Database list, create, metrics, start/stop, backup/restore, access/rules, attach/detach, resources |
| `/storage`, `/storage/[id]` | Bucket list, create, upload, presigned URL, delete file |
| `/billing` | Plans, checkout, cancel, invoices, payment verify |
| `/security-center` | Security reports and run scan |
| `/checks` (assigned) | Quality check runs and run new check |
| `/model-router` (assigned) | Model router logs and test route |
| `/support` (assigned) | Support tickets list and create |
| `/admin` | Overview, users, projects, billing, support, audit, reports, settings, announcements |
| `/settings` | 6 tabs: General, 2FA and Sessions, Git/Webhooks, Team RBAC, API Keys, Audit Logs |
| `/teams` | Organization, members, roles, invitations |
| `/api-keys` | API key create, list, revoke |
| `/audit-logs` | Audit log list |
| `/notifications` | User notifications |

### API endpoints

**Auth** (`auth.controller.ts`)
- `POST /auth/register`, `GET /auth/verify`, `POST /auth/verify-otp`, `POST /auth/resend-verification`
- `POST /auth/login`, `POST /auth/login/2fa`
- `POST /auth/refresh`, `POST /auth/logout`
- `GET /auth/profile`, `PATCH /auth/profile`
- `POST /auth/2fa/setup|enable|disable`
- `GET /auth/sessions`
- Google and GitHub OAuth start and callback routes

**API keys** (`api-keys.controller.ts`)
- `POST /api-keys`, `GET /api-keys`, `DELETE /api-keys/:id`

**Organizations and teams** (`organizations.controller.ts`)
- `GET /organizations`, `POST /organizations`
- `PATCH /organizations/:id`, `DELETE /organizations/:id`, `POST /organizations/:id/leave`
- `GET /organizations/:id/members`
- `POST /organizations/invitations/accept`
- `POST /organizations/:id/invitations`, `POST /organizations/:id/invitations/:inviteId/resend`, `DELETE /organizations/:id/invitations/:inviteId`
- `PATCH /organizations/:id/members/:memberId/role`, `DELETE /organizations/:id/members/:memberId`

**Activity** (`activity.controller.ts`)
- `GET /audit-logs`
- `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`

**Databases** (`databases.controller.ts`, `project-insights.controller.ts`)
- `POST /databases`, `GET /databases`, `GET /databases/:id`, `GET /databases/:id/metrics`
- `POST /databases/:id/start|stop|restart`
- `POST /databases/:id/backup`, `POST /databases/:id/backups/:backupId/restore`, `DELETE /databases/:id/backups/:backupId`
- `PATCH /databases/:id/access`, `PATCH /databases/:id/resources`
- `POST /databases/:id/attach|detach`
- `POST /projects/:id/storage/attach-bucket` (shared contract with Person 1's env vars)

**Storage** (`storage.controller.ts`)
- `POST /storage/buckets`, `GET /storage/buckets`, `GET /storage/buckets/:id`, `DELETE /storage/buckets/:id`
- `POST /storage/buckets/:id/upload`
- `GET /storage/buckets/:id/files/:key/url`
- `DELETE /storage/buckets/:id/files/:key`

**Billing** (`billing.controller.ts`)
- `GET /billing/plans`, `GET /billing/subscription`
- `POST /billing/checkout`, `POST /billing/cancel`
- `GET /billing/invoices`, `GET /billing/invoices/:id/download`
- `POST /billing/sandbox/complete/:txRef`, `GET /billing/verify/:txRef`
- Chapa and Telebirr webhook routes

**Security and checks** (`platform.controller.ts`, assigned)
- `GET /platform/security`, `POST /platform/security/scan`

**Model router** (`platform.controller.ts`, assigned)
- `GET /platform/model-router`, `POST /platform/model-router/test`

**Support** (`platform.controller.ts`, assigned)
- `GET /platform/support`, `POST /platform/support`

**Admin** (`admin.controller.ts`)
- `GET /admin/overview|resources|health|users|projects|plans|subscriptions|support|audit-logs|settings|announcements`
- `PATCH /admin/users/:id/status|verify`
- `PATCH /admin/projects/:id/status`
- `POST /admin/plans`, `PATCH /admin/plans/:id`, `PATCH /admin/subscriptions/:id`
- `PATCH /admin/support/:id`
- `PATCH /admin/settings`
- `POST /admin/announcements`, `PATCH /admin/announcements/:id`, `DELETE /admin/announcements/:id`

### Backend services and modules

| File | Role |
|---|---|
| `auth/auth.service.ts`, `users/users.service.ts` | JWT, refresh tokens, profile, 2FA, mail verify |
| `auth/api-keys/api-keys.service.ts` | Scoped API keys with SHA-256 hash |
| `organizations/organizations.service.ts` | Workspace, members, roles, invitations |
| `databases/databases.service.ts` | Docker DB containers, private networks, pg_hba rules, backups |
| `storage/storage.service.ts` | MinIO S3 buckets, policies, uploads, presigned URLs |
| `billing/billing.service.ts` | Plans, Chapa/Telebirr checkout, webhooks, quotas |
| `activity/activity.service.ts` | Audit logs and notifications |
| `admin/admin.service.ts` | Admin ops, users, plans, support tickets, settings, announcements |
| `platform/platform.service.ts` (security, checks, model router, support parts) | Assigned functions |
| `platform/quality-check.service.ts`, `security-scan.service.ts` | Quality checks and security scans |
| `common/backup/platform-backup.service.ts` | Backup and DR helpers |
| Guards and crypto | `common/guards/*` (OrgRoleGuard, RequireRole), `common/crypto/encryption.service.ts` |

### Database tables

`User`, `RefreshToken`, `OAuthAccount`, `VerificationToken`, `PasswordResetToken`, `Organization`, `OrganizationMember`, `OrganizationInvitation`,
`ApiKey`, `DatabaseInstance`, `DatabaseBackup`, `StorageBucket`, `Plan`, `Subscription`, `PaymentTransaction`, `AuditLog`, `Notification`,
plus assigned: `SupportTicket`, `PlatformAnnouncement`, `SystemSetting`, `QualityCheckRun`, `SecurityAuditReport`, `ModelRouterLog`.

### Tests

- `auth/auth.service.spec.ts`
- `auth/api-keys/api-keys.spec.ts`
- `organizations/org-rbac.spec.ts`
- `databases/databases.service.spec.ts`
- `storage/storage.service.spec.ts`
- `billing/billing.service.spec.ts`
- `admin/admin.service.spec.ts`
- `common/crypto/encryption.service.spec.ts`
- `platform/platform-choice-b.spec.ts` and `platform/platform.service.spec.ts` — Person 2 keeps the security, checks, model router and support cases.

### Shared with Person 2 (to build for both)

- `OrgRoleGuard` with `@RequireRole` and `@OrgRole` decorators. Apply on all workspace routes.
- `EncryptionService` for secrets at rest.
- `AuditService` / `ActivityService` log writer. Both people call it.
- `EmailService` for verification, reset, invites and pipeline notify.
- `workspaceWhere()` and workspace scope helpers.

### Defense story

"I built the private cloud data layer and multi-tenant control plane: isolated Docker databases on private networks, MinIO S3 storage, OAuth/2FA/RBAC/API keys, workspace teams, Chapa billing with quota enforcement, admin operations, quality checks and security scans."

---

## Unassigned Modules — Final Owners

| Module | Pages | APIs | Tables / services | Owner | Reason |
|---|---|---|---|---|---|
| Quality checks | `/checks` | `GET /platform/checks`, `POST /platform/checks/run` | `QualityCheckRun`, `quality-check.service.ts` | **Person 2** | Same module as security scans; both are platform verification |
| Request traces | `/traces` | `GET /platform/traces`, `POST /platform/traces/sample` | `RequestTrace`, trace methods in `platform.service.ts` | **Person 1** | Part of observability; page is already listed on Person 1 side |
| Edge cache | `/edge-cache` | `GET /platform/edge-cache`, `POST /platform/edge-cache/purge` | `edge-cache.service.ts` | **Person 1** | Part of Caddy edge routing |
| Feature toggles | `/toggles` | `/platform/toggles*`, `GET /public/toggles/:projectId`, `GET /telemetry/toggles/:projectId` | `FeatureToggle` | **Person 1** | Release control linked to deploys and public runtime |
| Compute (pods, volumes, workers) | `/compute` | `/platform/compute*` | `CloudPod`, `PersistentVolume`, `BackgroundWorker` | **Person 1** | Docker runtime next to the build and container engine |
| Durable pipelines | `/pipelines` | `GET/POST /platform/pipelines`, `POST /platform/pipelines/:id/retry`, `DELETE /platform/pipelines/:id` | `DurablePipeline` | **Person 1** | Job runtime next to build queue; uses Person 2's email |
| Network and media | `/network` | `/platform/network-media*` | `PrivateLinkConfig`, `MediaDomainRule` | **Person 1** | Edge routing and media optimization |
| Copilot diagnostics | `/copilot` | `GET /platform/copilot`, `POST /platform/copilot/diagnose` | `gemini-client.util.ts`, `repo-workspace.util.ts` | **Person 1** | Diagnoses deployments that Person 1 owns |
| Support tickets (user side) | `/support` | `GET /platform/support`, `POST /platform/support` | `SupportTicket` | **Person 2** | Same table as `/admin/support` already owned by Person 2 |
| Model router | `/model-router` | `GET /platform/model-router`, `POST /platform/model-router/test` | `ModelRouterLog` | **Person 2** | Provider, fallback and cost operations; same group as admin/monitoring |
| Announcements and system settings | part of `/admin`, banner on public pages | `/admin/announcements*`, `/admin/settings`, `GET /announcements/active` | `PlatformAnnouncement`, `SystemSetting` | **Person 2** | Part of the admin area already owned by Person 2 |

## Shared Pages and Shell (both people)

- `ConsoleShell` layout: sidebar, theme toggle, workspace switcher.
- Static pages: `/about`, `/contact`, `/privacy`, `/terms`.
- Landing `/` (each person adds sections for their modules).
- E2E test: `apps/web/e2e/happy-path.spec.ts` (both people update it when a flow changes).

## Handoff Contract (agree before coding)

1. Person 2 finishes `OrgRoleGuard` and decorators first. Person 1 uses them on all new routes.
2. Person 2 finishes `AuditService` and `EncryptionService` first. Both people call them.
3. Database and Storage attach actions write env vars into Person 1's `EnvironmentVariable` table and join Person 1's Docker project network (`semay-net-*`). Person 2 owns the attach code; Person 1 owns the network and env var model.
4. Person 1's compute pods can attach volumes (`PersistentVolume.attachedTo`). Person 2's admin overview reads pod and worker counts through `admin.service.ts`; keep those fields stable.
5. Both people keep shared DTO names and API paths unchanged. Any change is written here first.

## Demo Checklist per Person

**Person 1:** import a GitHub repo, deploy it, watch live logs, open runtime logs, rollback, add a domain and verify it, set firewall and toggle rules, view monitoring and traces, run a pod, run a pipeline, run copilot diagnose.

**Person 2:** register, verify email, login with 2FA, invite a team member with a role, create an API key, create a database and attach it to the project, upload a file and get a presigned URL, run a security scan and a quality check, pay or simulate a plan upgrade, view admin overview, resolve a support ticket.
