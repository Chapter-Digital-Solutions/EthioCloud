# Semay (EthioCloud) — Complete Database Design & Data Dictionary

**Schema Source:** [schema.prisma](file:///c:/Users/Hp/Projects/ethiocloud/packages/database/prisma/schema.prisma)  
**Database Engine:** PostgreSQL (`prisma-client-js` v5.22.0)  
**Scope:** All **39 tables**, column specifications, indexes, foreign keys, logical relationships, cascade rules, encryption rules, business logic, and migration history.

---

## 1. Database Architecture & Design Conventions

1. **Naming Convention:** Prisma models use `PascalCase` and fields use `camelCase`; PostgreSQL tables (`@@map`) and columns (`@map`) use `snake_case`.
2. **Primary Keys:**
   - **37 tables** use UUID v4 (`String @id @default(uuid())`).
   - **2 configuration tables** use natural string keys: `plans.id` (`VarChar(50)`) and `system_settings.key` (`VarChar(100)`).
3. **Referential Integrity Styles:**
   - **Strict SQL Foreign Keys (`@relation`):** 23 tables enforce PostgreSQL foreign-key constraints across identity, organizations, projects, deployments, domains, databases, storage, and billing.
   - **Logical / Denormalized References (No SQL FK):** Platform observability/compute/ops tables (`audit_logs`, `notifications`, `quality_check_runs`, `request_traces`, `feature_toggles`, `security_audit_reports`, `model_router_logs`, `cloud_pods`, `persistent_volumes`, `background_workers`, `durable_pipelines`, `media_domain_rules`, `private_link_configs`, `support_tickets`, `platform_announcements`, `system_settings`) store indexed `organization_id`, `project_id`, or `user_id` identifiers without SQL FKs so historical telemetry, audit trails, and background artifacts do not fail or cascade-delete unpredictably.
4. **Encryption-at-Rest (`enc:v1:...`):** Implemented in [encryption.service.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/common/crypto/encryption.service.ts) using AES-256-GCM keyed by `sha256(ENCRYPTION_KEY)` (validated at boot by [secrets.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/common/config/secrets.ts)).
5. **Multi-Tenancy (`Organization` Workspace Scope):** Implemented via `workspaceWhere(userId, organizationId)` and `ensureLegacyResourcesBackfilled` in [workspace-scope.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/common/workspace/workspace-scope.ts).

---

## 2. Entity-Relationship Diagrams

### 2.1 Core Relational Schema (Enforced PostgreSQL Foreign Keys)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "owns sessions"
    users ||--o{ oauth_accounts : "links providers"
    users ||--o{ organizations : "owns workspaces"
    users ||--o{ organization_members : "holds membership"
    users ||--o{ projects : "owns projects"
    users ||--o{ database_instances : "owns DBs"
    users ||--o{ storage_buckets : "owns buckets"
    users ||--o{ subscriptions : "billed user"
    users ||--o{ payment_transactions : "initiates payments"
    users ||--o{ api_keys : "created by"

    organizations ||--o{ organization_members : "contains members"
    organizations ||--o{ organization_invitations : "invites members"
    organizations ||--o{ projects : "scopes projects"
    organizations ||--o{ database_instances : "scopes DBs"
    organizations ||--o{ storage_buckets : "scopes buckets"
    organizations ||--o| subscriptions : "has workspace plan"
    organizations ||--o{ payment_transactions : "scopes payments"
    organizations ||--o{ api_keys : "scopes API keys"

    plans ||--o{ subscriptions : "governs quotas"
    plans ||--o{ payment_transactions : "target plan"

    projects ||--o{ deployments : "has builds"
    projects ||--o{ environment_variables : "stores env vars"
    projects ||--o{ custom_domains : "routes domains"
    projects ||--o{ container_metrics : "logs metrics"
    projects ||--o{ project_page_views : "logs page views"
    projects ||--o{ project_web_vitals : "logs web vitals"
    projects ||--o| project_firewall_configs : "configures WAF"

    database_instances ||--o{ database_backups : "backs up to"
```

### 2.2 Logical Workspace & Platform Module Relationships (Non-FK Links)

```mermaid
flowchart LR
    Org["organizations (id)"] -. "organization_id" .-> Platform["Platform & Ops Tables"]
    Proj["projects (id)"] -. "project_id" .-> ProjTools["quality_check_runs / request_traces / feature_toggles / security_audit_reports / background_workers / private_link_configs"]
    Usr["users (id)"] -. "user_id / actor_user_id" .-> Governance["audit_logs / notifications / support_tickets / platform_announcements / system_settings"]
    Org -. "organization_id" .-> Compute["cloud_pods / persistent_volumes / durable_pipelines / media_domain_rules / model_router_logs"]
    DB["database_instances"] -. "attach injects DATABASE_URL or REDIS_URL" .-> Env["environment_variables"]
```

---

## 3. Complete Data Dictionary (All 39 Tables)

---

### Domain A: Authentication & Identity (5 Tables)

#### 1. `users` (Prisma Model: `User`)
Primary account directory for both regular workspace users (`USER`) and platform operators (`SUPER_ADMIN`).

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Unique user identifier |
| `first_name` | `firstName` | `VarChar(100)` | No | — | — | Given name |
| `last_name` | `lastName` | `VarChar(100)` | No | — | — | Family name |
| `email` | `email` | `VarChar(255)` | No | — | `@unique` | Primary email login identifier |
| `password_hash` | `passwordHash` | `Text` | Yes | `null` | — | Bcrypt hash (`null` for OAuth-only signups) |
| `avatar_url` | `avatarUrl` | `Text` | Yes | `null` | — | Avatar URL (profile upload or OAuth photo) |
| `default_organization_id` | `defaultOrganizationId` | `VarChar(100)` | Yes | `null` | — | Last/preferred active workspace UUID |
| `two_factor_enabled` | `twoFactorEnabled` | `Boolean` | No | `false` | — | Enables TOTP 2FA challenge on password & OAuth login |
| `two_factor_secret` | `twoFactorSecret` | `Text` | Yes | `null` | Encrypted (`enc:v1:...`) | Base32 TOTP secret encrypted at rest |
| `two_factor_backup_codes` | `twoFactorBackupCodes` | `String[]` | No | `[]` | — | Recovery backup codes list |
| `role` | `role` | `VarChar(50)` | No | — | — | Global platform role: `'USER'` \| `'SUPER_ADMIN'` |
| `status` | `status` | `VarChar(50)` | No | — | — | Account state (e.g., `'ACTIVE'`, `'INACTIVE'`, `'SUSPENDED'`) |
| `email_verified` | `emailVerified` | `Boolean` | No | `false` | — | Email OTP verification state (auto-`true` on OAuth) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Account creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last profile/security update timestamp |

#### 2. `refresh_tokens` (Prisma Model: `RefreshToken`)
Tracks active refreshable browser/client sessions, supporting rotation, device/IP telemetry, and remote session revocation.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Session ID shown in `GET /auth/sessions` |
| `user_id` | `userId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`) | Owning user |
| `token_hash` | `tokenHash` | `VarChar(255)` | No | — | `@unique` | SHA-256 hash of raw refresh token |
| `user_agent` | `userAgent` | `VarChar(255)` | Yes | `null` | — | Client User-Agent header |
| `ip_address` | `ipAddress` | `VarChar(64)` | Yes | `null` | — | Client IP address at login/refresh |
| `last_active_at` | `lastActiveAt` | `DateTime` | No | `now()` | — | Updated when token is refreshed |
| `expires_at` | `expiresAt` | `DateTime` | No | — | — | Session expiry timestamp |
| `revoked_at` | `revokedAt` | `DateTime` | Yes | `null` | — | Non-null once logged out or revoked |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Session start timestamp |

#### 3. `oauth_accounts` (Prisma Model: `OAuthAccount`)
Links external OAuth identities (`GOOGLE`, `GITHUB`) to `User` records and persists encrypted GitHub repo tokens.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Link ID |
| `user_id` | `userId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`) | Target Semay user |
| `provider` | `provider` | `VarChar(50)` | No | — | `@@unique([provider, providerAccountId])` | `'GOOGLE'` \| `'GITHUB'` |
| `provider_account_id` | `providerAccountId` | `VarChar(255)` | No | — | `@@unique([provider, providerAccountId])` | Provider-issued user ID |
| `access_token` | `accessToken` | `Text` | Yes | `null` | Encrypted (`enc:v1:...`) | GitHub OAuth token used for repo listing & private cloning |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Link creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Token refresh timestamp |

#### 4. `verification_tokens` (Prisma Model: `VerificationToken`)
Short-lived email verification OTP/token store.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Record ID |
| `email` | `email` | `VarChar(255)` | No | — | `@@unique([email, token])` | Target email address |
| `token` | `token` | `VarChar(255)` | No | — | `@unique`, `@@unique([email, token])` | 6-digit OTP or verification token |
| `expires_at` | `expiresAt` | `DateTime` | No | — | — | Token expiration |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Issuance timestamp |

#### 5. `password_reset_tokens` (Prisma Model: `PasswordResetToken`)
Short-lived password reset OTP/token store.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Record ID |
| `email` | `email` | `VarChar(255)` | No | — | — | User email requesting reset |
| `token` | `token` | `VarChar(255)` | No | — | `@unique` | Reset token / OTP |
| `expires_at` | `expiresAt` | `DateTime` | No | — | — | Expiration deadline |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Issuance timestamp |

---

### Domain B: Workspaces, Team RBAC & API Keys (4 Tables)

#### 6. `organizations` (Prisma Model: `Organization`)
Multi-tenant workspace container isolating projects, databases, buckets, billing, and API keys.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Workspace UUID (`X-Organization-Id` context) |
| `owner_id` | `ownerId` | `UUID / String` | No | — | FK → `users.id` *(no cascade)* | Primary workspace owner |
| `name` | `name` | `VarChar(150)` | No | — | — | Display workspace name |
| `slug` | `slug` | `VarChar(150)` | No | — | `@unique` | Unique URL-safe workspace slug |
| `description` | `description` | `Text` | Yes | `null` | — | Optional workspace description |
| `logo_url` | `logoUrl` | `Text` | Yes | `null` | — | Workspace logo URL |
| `require_2fa` | `require2fa` | `Boolean` | No | `false` | — | Enforced by `OrgRoleGuard`: blocks non-2FA members from org routes |
| `webhook_url` | `webhookUrl` | `Text` | Yes | `null` | — | Outgoing webhook target URL |
| `webhook_events` | `webhookEvents` | `String[]` | No | `[]` | — | Subscribed event types |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Update timestamp |

#### 7. `organization_members` (Prisma Model: `OrganizationMember`)
Maps users to organizations with workspace RBAC roles.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Membership UUID |
| `organization_id` | `organizationId` | `UUID / String` | No | — | FK → `organizations.id` (`Cascade`), `@@unique([organizationId, userId])` | Target workspace |
| `user_id` | `userId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`), `@@unique([organizationId, userId])` | Member user |
| `role` | `role` | `VarChar(50)` | No | `'DEVELOPER'` | — | `'OWNER'` \| `'DEVELOPER'` \| `'VIEWER'` |
| `joined_at` | `joinedAt` | `DateTime` | No | `now()` | — | Membership join timestamp |

#### 8. `organization_invitations` (Prisma Model: `OrganizationInvitation`)
Stores pending and accepted email invitations to join an organization.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Invite ID |
| `organization_id` | `organizationId` | `UUID / String` | No | — | FK → `organizations.id` (`Cascade`), `@@index([organizationId, email])` | Inviting workspace |
| `email` | `email` | `VarChar(255)` | No | — | `@@index([organizationId, email])` | Invited recipient email |
| `role` | `role` | `VarChar(50)` | No | `'DEVELOPER'` | — | Assigned role on accept: `'DEVELOPER'` \| `'VIEWER'` |
| `token` | `token` | `VarChar(150)` | No | — | `@unique` | One-time acceptance token |
| `expires_at` | `expiresAt` | `DateTime` | No | — | — | Invitation expiration |
| `accepted_at` | `acceptedAt` | `DateTime` | Yes | `null` | — | Populated once accepted |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 9. `api_keys` (Prisma Model: `ApiKey`)
Scoped programmatic API keys authenticated by `JwtAuthGuard` and WebSocket `DeploymentsGateway`.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | API Key ID |
| `organization_id` | `organizationId` | `UUID / String` | No | — | FK → `organizations.id` (`Cascade`), `@@index([organizationId, createdAt])` | Scoped workspace |
| `created_by_user_id` | `createdByUserId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`) | Creator user |
| `name` | `name` | `VarChar(120)` | No | — | — | Human-readable label |
| `key_prefix` | `keyPrefix` | `VarChar(32)` | No | — | — | Display prefix (raw secret never stored) |
| `key_hash` | `keyHash` | `VarChar(128)` | No | — | `@unique` | SHA-256 hash used for lookup |
| `scopes` | `scopes` | `String[]` | No | `[]` | — | Permission scopes enforced per route |
| `expires_at` | `expiresAt` | `DateTime` | Yes | `null` | — | Optional expiry checked on auth |
| `last_used_at` | `lastUsedAt` | `DateTime` | Yes | `null` | — | Last authenticated request time |
| `revoked_at` | `revokedAt` | `DateTime` | Yes | `null` | — | Non-null once revoked |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

---

### Domain C: Projects, Deployments, Domains & Runtime Telemetry (8 Tables)

#### 10. `projects` (Prisma Model: `Project`)
Core PaaS application entity holding build config, runtime limits, scaling bounds, source mode, and active Docker container references.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Project UUID |
| `owner_id` | `ownerId` | `UUID / String` | No | — | FK → `users.id` *(no cascade)* | Creator / user owner |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | FK → `organizations.id` *(no cascade)* | Owning workspace |
| `name` | `name` | `VarChar(150)` | No | — | `@unique` | Globally unique slug (`<name>.localhost:8080`) |
| `framework` | `framework` | `VarChar(50)` | No | — | — | Detected/chosen stack (Next.js, NestJS, Laravel, Spring, Go, .NET, etc.) |
| `app_type` | `appType` | `VarChar(50)` | No | `'BACKEND'` | — | `'BACKEND'` \| `'FRONTEND_STATIC'` \| `'FULLSTACK_SSR'` \| `'DOCKER'` \| `'WORKER'` \| `'CRON_JOB'` |
| `cpu_limit` | `cpuLimit` | `Float` | No | `0.5` | — | Per-replica vCPU cap enforced against `Plan.maxCpu` |
| `memory_limit_mb` | `memoryLimitMb` | `Int` | No | `512` | — | Per-replica RAM cap (MB) enforced against `Plan.maxMemoryMb` |
| `port` | `port` | `Int` | Yes | `3000` | — | Internal container listening port |
| `health_check_path` | `healthCheckPath` | `VarChar(255)` | Yes | `'/'` | — | HTTP probe path (skipped for `WORKER`/`CRON_JOB`) |
| `restart_policy` | `restartPolicy` | `VarChar(50)` | No | `'unless-stopped'` | — | Docker restart policy: `'unless-stopped'` \| `'on-failure'` \| `'always'` \| `'no'` |
| `webhook_secret` | `webhookSecret` | `VarChar(128)` | Yes | `null` | — | HMAC-SHA256 secret for GitHub push webhooks |
| `container_id` | `containerId` | `VarChar(128)` | Yes | `null` | — | Primary/replica-1 Docker container ID |
| `repository_url` | `repositoryUrl` | `VarChar(255)` | Yes | `null` | — | GitHub repository URL or `owner/repo` |
| `repository_id` | `repositoryId` | `VarChar(100)` | Yes | `null` | — | GitHub repository numeric/external ID |
| `branch` | `branch` | `VarChar(100)` | Yes | `'main'` | — | Target Git branch |
| `build_command` | `buildCommand` | `VarChar(255)` | Yes | `null` | — | User build command override |
| `install_command` | `installCommand` | `VarChar(255)` | Yes | `null` | — | User dependency install override |
| `start_command` | `startCommand` | `VarChar(255)` | Yes | `null` | — | User runtime start override |
| `output_directory` | `outputDirectory` | `VarChar(255)` | Yes | `null` | — | Static/build artifact folder |
| `root_directory` | `rootDirectory` | `VarChar(255)` | Yes | `null` | — | Monorepo subdirectory root |
| `runtime_version` | `runtimeVersion` | `VarChar(50)` | Yes | `'node:20'` | — | Runtime base tag (Node, Python, PHP, Java, Go, .NET) |
| `source_type` | `sourceType` | `VarChar(30)` | No | `'GIT'` | — | `'GIT'` \| `'ARCHIVE'` \| `'TEMPLATE'` |
| `archive_key` | `archiveKey` | `VarChar(255)` | Yes | `null` | — | Stored ZIP archive identifier for `ARCHIVE` deploys |
| `archived_at` | `archivedAt` | `DateTime` | Yes | `null` | — | Soft-archive timestamp (preserves data; blocks rollback) |
| `tags` | `tags` | `String[]` | No | `[]` | — | Filterable project tags |
| `replicas` | `replicas` | `Int` | No | `1` | — | Desired replica count |
| `min_replicas` | `minReplicas` | `Int` | No | `1` | — | Minimum scaling bound |
| `max_replicas` | `maxReplicas` | `Int` | No | `5` | — | Maximum scaling bound |
| `container_ids` | `containerIds` | `String[]` | No | `[]` | — | All active Docker container IDs across replicas |
| `status` | `status` | `VarChar(50)` | No | — | — | Runtime status (e.g., `IDLE`, `BUILDING`, `RUNNING`, `STOPPED`, `FAILED`) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last update timestamp |

#### 11. `deployments` (Prisma Model: `Deployment`)
Immutable deployment run history, build logs, and rollback image references.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Deployment UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`) | Target project |
| `status` | `status` | `VarChar(50)` | No | — | — | `'QUEUED'` \| `'BUILDING'` \| `'READY'` \| `'ERROR'` \| `'CANCELLED'` |
| `commit_hash` | `commitHash` | `VarChar(100)` | Yes | `null` | — | Git SHA (used for historical commit redeploy) |
| `commit_message` | `commitMessage` | `Text` | Yes | `null` | — | Git commit subject / deploy label |
| `branch` | `branch` | `VarChar(100)` | Yes | `null` | — | Deployed branch |
| `environment` | `environment` | `VarChar(50)` | No | `'PRODUCTION'` | — | `'PRODUCTION'` \| `'PREVIEW'` |
| `pr_number` | `prNumber` | `Int` | Yes | `null` | — | Pull request number for preview deployments |
| `build_logs` | `buildLogs` | `Text` | Yes | `null` | — | Full build & deploy output logs |
| `failure_reason` | `failureReason` | `Text` | Yes | `null` | — | Error summary when `status = 'ERROR'` |
| `duration` | `duration` | `Int` | Yes | `null` | — | Build duration in seconds |
| `url` | `url` | `VarChar(255)` | Yes | `null` | — | Routed preview or production URL |
| `container_id` | `containerId` | `VarChar(128)` | Yes | `null` | — | Primary container produced |
| `container_ids` | `containerIds` | `String[]` | No | `[]` | — | All replica container IDs created |
| `image_name` | `imageName` | `VarChar(255)` | Yes | `null` | — | Built Docker image tag for instant rollback |
| `source_type` | `sourceType` | `VarChar(30)` | No | `'GIT'` | — | `'GIT'` \| `'ARCHIVE'` \| `'TEMPLATE'` |
| `archive_key` | `archiveKey` | `VarChar(255)` | Yes | `null` | — | ZIP archive key if archive-based |
| `replicas` | `replicas` | `Int` | No | `1` | — | Replica count deployed |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Queued timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Completion/update timestamp |

#### 12. `environment_variables` (Prisma Model: `EnvironmentVariable`)
Environment-scoped key/value pairs injected at build and container runtime (including DB connection URLs and service links).

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Env var UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`), `@@unique([projectId, key, environment])` | Target project |
| `key` | `key` | `VarChar(255)` | No | — | `@@unique([projectId, key, environment])` | Variable name (e.g., `DATABASE_URL`) |
| `value` | `value` | `Text` | No | — | Encrypted when secret | Stored value (masked on read if `is_secret`) |
| `environment` | `environment` | `VarChar(50)` | No | `'ALL'` | `@@unique([projectId, key, environment])` | `'ALL'` \| `'DEVELOPMENT'` \| `'PREVIEW'` \| `'PRODUCTION'` |
| `is_secret` | `isSecret` | `Boolean` | No | `false` | — | Masks value (`'••••••••'`) in `GET /projects/:id` |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Update timestamp |

#### 13. `custom_domains` (Prisma Model: `CustomDomain`)
Custom DNS bindings, verification status, SSL status, and HTTP redirect rules synced to Caddy.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Domain UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`) | Target project |
| `domain` | `domain` | `VarChar(255)` | No | — | `@unique` | Globally unique custom hostname |
| `verified` | `verified` | `Boolean` | No | `false` | — | DNS TXT/CNAME verification result |
| `ssl_status` | `sslStatus` | `VarChar(50)` | No | `'PENDING'` | — | `'PENDING'` \| `'PROVISIONING'` \| `'SECURED'` |
| `verification_token` | `verificationToken` | `VarChar(128)` | No | — | — | TXT challenge token (`_semay-verify.<domain>`) |
| `redirect_to` | `redirectTo` | `VarChar(255)` | Yes | `null` | — | Optional redirect destination host/URL |
| `redirect_status_code` | `redirectStatusCode` | `Int` | Yes | `null` | — | Redirect HTTP status (301/302/307/308) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Added timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Update timestamp |

#### 14. `container_metrics` (Prisma Model: `ContainerMetric`)
Time-series Docker resource utilization snapshots per project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Metric sample UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`), `@@index([projectId, createdAt])` | Monitored project |
| `cpu_percent` | `cpuPercent` | `Float` | No | `0.0` | — | Sampled CPU % |
| `memory_mb` | `memoryMb` | `Float` | No | `0.0` | — | Used RAM in MB |
| `memory_limit_mb` | `memoryLimitMb` | `Int` | No | `512` | — | Allocated RAM ceiling in MB |
| `net_rx_mb` | `netRxMb` | `Float` | No | `0.0` | — | Network ingress (MB) |
| `net_tx_mb` | `netTxMb` | `Float` | No | `0.0` | — | Network egress (MB) |
| `status` | `status` | `VarChar(50)` | No | `'HEALTHY'` | — | Health state at sample time |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([projectId, createdAt])` | Sample timestamp (`1h`/`24h`/`7d` charts) |

#### 15. `project_page_views` (Prisma Model: `ProjectPageView`)
Web analytics page-view events ingested per project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Event UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`), `@@index([projectId, createdAt])`, `@@index([projectId, path, createdAt])` | Target project |
| `path` | `path` | `VarChar(255)` | No | — | `@@index([projectId, path, createdAt])` | Visited URL path |
| `referrer` | `referrer` | `VarChar(255)` | Yes | `null` | — | HTTP Referer |
| `country` | `country` | `VarChar(16)` | No | `'ET'` | — | 2-letter country code |
| `visitor_hash` | `visitorHash` | `VarChar(64)` | No | — | — | Privacy-preserving anonymized visitor hash |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | Indexed | Event timestamp |

#### 16. `project_web_vitals` (Prisma Model: `ProjectWebVital`)
Real-user Core Web Vitals speed insights telemetry per project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Vital sample UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | FK → `projects.id` (`Cascade`), `@@index([projectId, createdAt])` | Target project |
| `path` | `path` | `VarChar(255)` | No | — | — | Measured route path |
| `lcp` | `lcp` | `Float` | Yes | `null` | — | Largest Contentful Paint (ms) |
| `cls` | `cls` | `Float` | Yes | `null` | — | Cumulative Layout Shift |
| `inp` | `inp` | `Float` | Yes | `null` | — | Interaction to Next Paint (ms) |
| `fcp` | `fcp` | `Float` | Yes | `null` | — | First Contentful Paint (ms) |
| `ttfb` | `ttfb` | `Float` | Yes | `null` | — | Time to First Byte (ms) |
| `device` | `device` | `VarChar(32)` | Yes | `'desktop'` | — | Device form factor |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([projectId, createdAt])` | Sample timestamp |

#### 17. `project_firewall_configs` (Prisma Model: `ProjectFirewallConfig`)
1-to-1 WAF, IP blocklist, and rate-limit policy for a project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Config UUID |
| `project_id` | `projectId` | `UUID / String` | No | — | `@unique`, FK → `projects.id` (`Cascade`) | Enforces 1:1 per project |
| `enabled` | `enabled` | `Boolean` | No | `true` | — | Master WAF toggle |
| `ddos_protection` | `ddosProtection` | `Boolean` | No | `true` | — | DDoS shield flag |
| `block_bots` | `blockBots` | `Boolean` | No | `false` | — | Automated bot blocking toggle |
| `blocked_ips` | `blockedIps` | `String[]` | No | `[]` | — | Blocked IPs/CIDRs pushed to Caddy |
| `rate_limit_rpm` | `rateLimitRpm` | `Int` | No | `120` | — | Requests per minute limit |
| `rate_limit_path` | `rateLimitPath` | `VarChar(255)` | No | `'/api/*'` | — | Route pattern for rate limiting |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last policy change |

---

### Domain D: Managed Databases & Object Storage (3 Tables)

#### 18. `database_instances` (Prisma Model: `DatabaseInstance`)
Workspace-scoped managed Docker database services (`POSTGRES`, `REDIS`, `MYSQL`, `MONGODB`) attachable to projects.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Database UUID |
| `owner_id` | `ownerId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`) | Provisioning user |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | FK → `organizations.id` *(no cascade)* | Owning workspace (`maxDatabases` quota scope) |
| `name` | `name` | `VarChar(150)` | No | — | — | Instance display name |
| `type` | `type` | `VarChar(50)` | No | — | — | `'POSTGRES'` \| `'REDIS'` \| `'MYSQL'` \| `'MONGODB'` |
| `engine_version` | `engineVersion` | `VarChar(32)` | Yes | `null` | — | Docker engine tag/version |
| `region` | `region` | `VarChar(64)` | No | `'addis-ababa-1'` | — | Logical deployment region |
| `status` | `status` | `VarChar(50)` | No | — | — | `'PROVISIONING'` \| `'ACTIVE'` \| `'SUSPENDED'` |
| `public_access` | `publicAccess` | `Boolean` | No | `false` | — | Controls external port exposure |
| `host` | `host` | `VarChar(255)` | No | — | — | Public connection hostname |
| `port` | `port` | `Int` | Yes | `null` | — | Public mapped port |
| `internal_host` | `internalHost` | `VarChar(255)` | Yes | `null` | — | Docker bridge network hostname |
| `internal_port` | `internalPort` | `Int` | Yes | `null` | — | Internal engine port |
| `db_name` | `dbName` | `VarChar(150)` | No | — | — | Database schema/namespace name |
| `username` | `username` | `VarChar(150)` | No | — | — | Database user |
| `password` | `password` | `VarChar(255)` | No | — | Encrypted (`enc:v1:...`) | Generated DB password |
| `connection_string` | `connectionString` | `Text` | No | — | Encrypted (`enc:v1:...`) | External connection URI |
| `internal_connection_string` | `internalConnectionString` | `Text` | Yes | `null` | Encrypted (`enc:v1:...`) | Container-to-container URI |
| `container_id` | `containerId` | `VarChar(128)` | Yes | `null` | — | Docker container ID |
| `volume_name` | `volumeName` | `VarChar(150)` | Yes | `null` | — | Docker persistent volume name |
| `cpu_limit` | `cpuLimit` | `Float` | No | `0.5` | — | vCPU allocation (checked against `Plan.maxCpu`) |
| `memory_limit_mb` | `memoryLimitMb` | `Int` | No | `512` | — | RAM allocation (checked against `Plan.maxMemoryMb`) |
| `storage_used_mb` | `storageUsedMb` | `Float` | No | `0.0` | — | Measured disk usage (MB) |
| `ip_whitelist` | `ipWhitelist` | `Text` | Yes | `""` | — | Allowed IP/CIDR list (`pg_hba.conf` / network enforcement) |
| `access_enforced` | `accessEnforced` | `Boolean` | No | `true` | — | Whether IP allowlist is enforced |
| `last_backup_at` | `lastBackupAt` | `DateTime` | Yes | `null` | — | Latest snapshot timestamp |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last update timestamp |

#### 19. `database_backups` (Prisma Model: `DatabaseBackup`)
Snapshot metadata for managed database dumps stored in MinIO/S3.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Backup UUID |
| `database_id` | `databaseId` | `UUID / String` | No | — | FK → `database_instances.id` (`Cascade`) | Source database |
| `name` | `name` | `VarChar(150)` | Yes | `null` | — | Optional backup label |
| `status` | `status` | `VarChar(50)` | No | `'COMPLETED'` | — | `'PENDING'` \| `'COMPLETED'` \| `'FAILED'` |
| `storage_key` | `storageKey` | `VarChar(255)` | No | — | — | Object key in MinIO backup bucket |
| `size_mb` | `sizeMb` | `Float` | No | `0.0` | — | Dump file size (MB) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Backup timestamp |

#### 20. `storage_buckets` (Prisma Model: `StorageBucket`)
S3-compatible MinIO object storage buckets scoped to a workspace and metered against `Plan.maxStorageMb`.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Bucket UUID |
| `owner_id` | `ownerId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`) | Creator user |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | FK → `organizations.id` *(no cascade)* | Owning workspace |
| `name` | `name` | `VarChar(150)` | No | — | — | S3 bucket name |
| `tier` | `tier` | `VarChar(50)` | No | — | — | `'STARTER_1GB'` \| `'PRO_20GB'` \| `'SCALE_100GB'` |
| `size_mb` | `sizeMb` | `Int` | No | — | — | Allocated quota (e.g., `1024`, `20480`, `102400`) |
| `used_mb` | `usedMb` | `Float` | No | `0.0` | — | Consumed storage (MB) |
| `access_key` | `accessKey` | `VarChar(150)` | No | — | — | Per-bucket IAM access key |
| `secret_key` | `secretKey` | `VarChar(255)` | No | — | Encrypted (`enc:v1:...`) | Per-bucket IAM secret key |
| `endpoint_url` | `endpointUrl` | `VarChar(255)` | No | — | — | MinIO S3 endpoint URL |
| `is_public` | `isPublic` | `Boolean` | No | `true` | — | Public vs private read policy |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last update timestamp |

---

### Domain E: Billing, Plans & ETB Transactions (3 Tables)

#### 21. `plans` (Prisma Model: `Plan`)
Subscription tier definitions with ETB pricing and resource quota ceilings.

Default tiers defined in [billing.service.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/billing/billing.service.ts#L36-L69):
- `free`: 0 ETB — 2 projects, 512 MB RAM, 0.5 vCPU, 1,024 MB storage, 1 DB
- `starter`: 450 ETB — 10 projects, 2,048 MB RAM, 1.0 vCPU, 20,480 MB storage, 5 DBs
- `pro`: 1,800 ETB — 50 projects, 4,096 MB RAM, 2.0 vCPU, 102,400 MB storage, 20 DBs

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `VarChar(50)` | No | — | PK | Plan slug (`'free'`, `'starter'`, `'pro'`, custom) |
| `name` | `name` | `VarChar(100)` | No | — | — | Display plan name |
| `price_etb` | `priceEtb` | `Int` | No | — | — | Monthly price in Ethiopian Birr (ETB) |
| `max_projects` | `maxProjects` | `Int` | No | — | — | Max projects (`-1` = unlimited) |
| `max_memory_mb` | `maxMemoryMb` | `Int` | No | — | — | Max RAM per project/DB (MB) |
| `max_cpu` | `maxCpu` | `Float` | No | `0.5` | — | Max vCPU per project/DB |
| `max_storage_mb` | `maxStorageMb` | `Int` | No | — | — | Total workspace bucket allocation (MB) |
| `max_databases` | `maxDatabases` | `Int` | No | — | — | Max managed DBs (`-1` = unlimited) |
| `description` | `description` | `Text` | Yes | `null` | — | Plan marketing summary |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last admin update timestamp |

#### 22. `subscriptions` (Prisma Model: `Subscription`)
One active billing subscription per workspace (`organization_id @unique`), preventing cross-workspace overwrites.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Subscription UUID |
| `user_id` | `userId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`), `@@index([userId])` | Subscribing user |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@unique`, FK → `organizations.id` (`Cascade`) | Workspace owning this subscription |
| `plan_id` | `planId` | `VarChar(50)` | No | `'free'` | FK → `plans.id` *(no cascade)* | Active plan ID |
| `status` | `status` | `VarChar(50)` | No | `'ACTIVE'` | — | `'ACTIVE'` \| `'PAST_DUE'` \| `'CANCELLED'` |
| `provider` | `provider` | `VarChar(50)` | No | `'FREE'` | — | `'FREE'` \| `'CHAPA'` \| `'TELEBIRR'` |
| `current_period_start` | `currentPeriodStart` | `DateTime` | No | `now()` | — | Billing cycle start |
| `current_period_end` | `currentPeriodEnd` | `DateTime` | Yes | `null` | — | Billing cycle renewal/end date |
| `grace_period_ends_at` | `gracePeriodEndsAt` | `DateTime` | Yes | `null` | — | Automated `PAST_DUE` → `'free'` downgrade deadline |
| `cancelled_at` | `cancelledAt` | `DateTime` | Yes | `null` | — | User cancellation timestamp |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last update timestamp |

#### 23. `payment_transactions` (Prisma Model: `PaymentTransaction`)
ETB payment ledger for Chapa and Telebirr checkouts, webhook reconciliation, and invoice generation.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Transaction UUID |
| `user_id` | `userId` | `UUID / String` | No | — | FK → `users.id` (`Cascade`), `@@index([userId, createdAt])` | Paying user |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | FK → `organizations.id` (`SetNull`), `@@index([organizationId, createdAt])` | Target workspace (`SetNull` preserves audit ledger) |
| `plan_id` | `planId` | `VarChar(50)` | No | — | FK → `plans.id` *(no cascade)* | Purchased plan |
| `tx_ref` | `txRef` | `VarChar(150)` | No | — | `@unique` | Idempotent merchant reference (`semay-...`) |
| `amount_etb` | `amountEtb` | `Int` | No | — | — | Charge amount in ETB |
| `currency` | `currency` | `VarChar(10)` | No | `'ETB'` | — | Currency code |
| `provider` | `provider` | `VarChar(50)` | No | `'CHAPA'` | — | `'CHAPA'` \| `'TELEBIRR'` |
| `status` | `status` | `VarChar(50)` | No | `'PENDING'` | — | `'PENDING'` \| `'SUCCESS'` \| `'FAILED'` |
| `checkout_url` | `checkoutUrl` | `Text` | Yes | `null` | — | Hosted payment page URL |
| `chapa_reference` | `chapaReference` | `VarChar(150)` | Yes | `null` | — | Gateway-returned reference ID |
| `raw_webhook_payload` | `rawWebhookPayload` | `Text` | Yes | `null` | — | Raw JSON webhook body for auditing |
| `verified_at` | `verifiedAt` | `DateTime` | Yes | `null` | — | Timestamp payment was verified |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | Indexed | Initiation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Update timestamp |

---

### Domain F: Platform Compute, Pipelines, Routing & Tooling (11 Tables)

> All 11 tables use logical `organization_id` / `project_id` indexing without SQL foreign-key constraints.

#### 24. `quality_check_runs` (Prisma Model: `QualityCheckRun`)
Stores automated repository/code check execution results (`TYPECHECK`, `LINT`, `UNIT_TESTS`).

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Run UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | — | Logical target project |
| `project_name` | `projectName` | `VarChar(150)` | No | — | — | Snapshot project name |
| `branch` | `branch` | `VarChar(100)` | No | `'main'` | — | Checked branch |
| `check_type` | `checkType` | `VarChar(60)` | No | — | — | `'TYPECHECK'` \| `'LINT'` \| `'UNIT_TESTS'` |
| `status` | `status` | `VarChar(30)` | No | — | — | `'PASSED'` \| `'FAILED'` \| `'RUNNING'` |
| `duration_ms` | `durationMs` | `Int` | No | `0` | — | Execution time in ms |
| `summary` | `summary` | `Text` | No | — | — | Output summary / error log |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Run timestamp |

#### 25. `request_traces` (Prisma Model: `RequestTrace`)
Distributed request tracing records and nested span timings.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Record UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | — | Logical project ID |
| `project_name` | `projectName` | `VarChar(150)` | No | — | — | Snapshot project name |
| `trace_id` | `traceId` | `VarChar(64)` | No | — | — | Trace correlation ID |
| `method` | `method` | `VarChar(12)` | No | — | — | HTTP verb (`GET`, `POST`, etc.) |
| `path` | `path` | `VarChar(255)` | No | — | — | Request route path |
| `status_code` | `statusCode` | `Int` | No | — | — | HTTP response status |
| `total_ms` | `totalMs` | `Int` | No | — | — | End-to-end latency (ms) |
| `spans` | `spans` | `Json` | No | — | — | Array of span objects (`name`, `durationMs`) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Trace timestamp |

#### 26. `feature_toggles` (Prisma Model: `FeatureToggle`)
Per-project feature flag definitions with percentage rollouts and targeted user emails.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Flag UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | `@@unique([projectId, key])` | Logical project ID |
| `key` | `key` | `VarChar(120)` | No | — | `@@unique([projectId, key])` | Unique flag key per project |
| `description` | `description` | `VarChar(255)` | Yes | `null` | — | Optional toggle description |
| `enabled` | `enabled` | `Boolean` | No | `false` | — | Global on/off switch |
| `rollout_percent` | `rolloutPercent` | `Int` | No | `100` | — | Percentage rollout (`0`–`100`) |
| `target_emails` | `targetEmails` | `String[]` | No | `[]` | — | Targeted beta user emails |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last edit timestamp |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 27. `security_audit_reports` (Prisma Model: `SecurityAuditReport`)
Stores security scan findings from `npm audit` / Trivy CVE scans and config checks.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Report UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | — | Logical project ID |
| `project_name` | `projectName` | `VarChar(150)` | No | — | — | Snapshot project name |
| `scan_kind` | `scanKind` | `VarChar(40)` | No | — | — | `'CONFIG_AUDIT'` \| `'CVE_SCAN'` |
| `severity` | `severity` | `VarChar(20)` | No | — | — | `'LOW'` \| `'MEDIUM'` \| `'HIGH'` \| `'PASS'` |
| `title` | `title` | `VarChar(200)` | No | — | — | Finding headline |
| `recommendation` | `recommendation` | `Text` | No | — | — | Remediation guidance / CVE details |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Scan timestamp |

#### 28. `model_router_logs` (Prisma Model: `ModelRouterLog`)
Telemetry ledger for AI Copilot and Model Router API requests (Gemini / fallback routing).

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Log UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope |
| `provider` | `provider` | `VarChar(60)` | No | — | — | Provider name (e.g. `google-gemini`) |
| `model` | `model` | `VarChar(100)` | No | — | — | Model identifier (e.g. `gemini-2.5-flash`) |
| `fallback_used` | `fallbackUsed` | `Boolean` | No | `false` | — | Whether fallback route triggered |
| `tokens_used` | `tokensUsed` | `Int` | No | `0` | — | Total token count |
| `latency_ms` | `latencyMs` | `Int` | No | `0` | — | Model response latency |
| `cost_usd` | `costUsd` | `Float` | No | `0` | — | Estimated request cost (USD) |
| `status` | `status` | `VarChar(30)` | No | — | — | Execution status (`SUCCEEDED`, `FAILED`) |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Request timestamp |

#### 29. `cloud_pods` (Prisma Model: `CloudPod`)
Ephemeral cloud compute container pods with automatic expiration timestamps.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Pod UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `name` | `name` | `VarChar(120)` | No | — | — | Pod name |
| `runtime` | `runtime` | `VarChar(80)` | No | `'node:20-alpine'` | — | Docker image runtime |
| `cpu_limit` | `cpuLimit` | `Float` | No | `0.5` | — | vCPU allocation |
| `memory_mb` | `memoryMb` | `Int` | No | `512` | — | Memory allocation (MB) |
| `container_id` | `containerId` | `VarChar(120)` | Yes | `null` | — | Docker container ID |
| `status` | `status` | `VarChar(30)` | No | `'RUNNING'` | — | Pod lifecycle status |
| `expires_at` | `expiresAt` | `DateTime` | No | — | — | Scheduled cleanup expiry |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 30. `persistent_volumes` (Prisma Model: `PersistentVolume`)
Persistent storage volume definitions and host-mount bindings attached to compute pods/projects.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Volume UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `name` | `name` | `VarChar(120)` | No | — | — | Volume name |
| `size_gb` | `sizeGb` | `Int` | No | `10` | — | Allocated capacity (GB) |
| `mount_path` | `mountPath` | `VarChar(200)` | No | `'/data'` | — | Container mount target path |
| `host_path` | `hostPath` | `VarChar(500)` | Yes | `null` | — | Host filesystem path for `-v` bind mount |
| `attached_to` | `attachedTo` | `VarChar(120)` | Yes | `null` | — | Attached container/resource name |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 31. `background_workers` (Prisma Model: `BackgroundWorker`)
Managed background worker jobs associated with a project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Worker UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | — | Logical parent project |
| `project_name` | `projectName` | `VarChar(150)` | No | — | — | Snapshot project name |
| `name` | `name` | `VarChar(120)` | No | — | — | Worker process label |
| `command` | `command` | `VarChar(255)` | No | — | — | Worker CLI command |
| `status` | `status` | `VarChar(30)` | No | `'RUNNING'` | — | Worker runtime status |
| `pid` | `pid` | `Int` | Yes | `null` | — | OS/process PID |
| `restarts` | `restarts` | `Int` | No | `0` | — | Restart counter |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 32. `durable_pipelines` (Prisma Model: `DurablePipeline`)
Multi-step durable workflow state records.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Pipeline run UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope |
| `name` | `name` | `VarChar(150)` | No | — | — | Workflow name |
| `status` | `status` | `VarChar(30)` | No | — | — | `'SUCCEEDED'` \| `'FAILED'` \| `'RETRYING'` |
| `steps` | `steps` | `Json` | No | — | — | Step statuses, retries, and payloads |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Start timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last transition timestamp |

#### 33. `media_domain_rules` (Prisma Model: `MediaDomainRule`)
Image optimization whitelist rules (allowed hostnames, target formats, max dimensions).

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Rule UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `hostname` | `hostname` | `VarChar(255)` | No | — | — | Allowed origin media hostname |
| `formats` | `formats` | `String[]` | No | `["webp", "avif"]` | — | Output compression formats |
| `max_width` | `maxWidth` | `Int` | No | `1920` | — | Max output pixel width |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | — | Creation timestamp |

#### 34. `private_link_configs` (Prisma Model: `PrivateLinkConfig`)
Static outbound IP / private VPC peering settings per project.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Config UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId])` | Workspace scope |
| `project_id` | `projectId` | `UUID / String` | No | — | `@unique` | 1:1 per logical project |
| `project_name` | `projectName` | `VarChar(150)` | No | — | — | Snapshot project name |
| `static_ip` | `staticIp` | `VarChar(64)` | No | — | — | Assigned static IP address |
| `vpc_peer_id` | `vpcPeerId` | `VarChar(120)` | Yes | `null` | — | Optional VPC peer identifier |
| `enabled` | `enabled` | `Boolean` | No | `true` | — | Enabled flag |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last update timestamp |

---

### Domain G: Governance, Notifications, Support & Super Admin (5 Tables)

#### 35. `audit_logs` (Prisma Model: `AuditLog`)
Immutable security & operational event log across user actions, workspace changes, billing, and Super Admin operations.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Event UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace scope (if org-scoped) |
| `actor_user_id` | `actorUserId` | `UUID / String` | Yes | `null` | `@@index([actorUserId, createdAt])` | Acting user UUID |
| `actor_email` | `actorEmail` | `VarChar(255)` | Yes | `null` | — | Snapshot actor email |
| `category` | `category` | `VarChar(50)` | No | — | `@@index([category, createdAt])` | `'auth'`, `'team'`, `'api_key'`, `'billing'`, `'admin'`, `'deploy'`, `'database'`, `'storage'`, `'domain'` |
| `action` | `action` | `VarChar(100)` | No | — | — | Machine-readable action key |
| `title` | `title` | `VarChar(255)` | No | — | — | Human-readable summary |
| `subtitle` | `subtitle` | `Text` | No | — | — | Detailed action description |
| `ip_address` | `ipAddress` | `VarChar(64)` | Yes | `null` | — | Request IP captured via request context |
| `user_agent` | `userAgent` | `VarChar(255)` | Yes | `null` | — | Request User-Agent captured via request context |
| `metadata` | `metadata` | `Json` | Yes | `null` | — | Structured event diff/context payload |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | Indexed in all 3 composite indexes | Event timestamp |

#### 36. `notifications` (Prisma Model: `Notification`)
In-app notification inbox per user and workspace.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Notification UUID |
| `user_id` | `userId` | `UUID / String` | No | — | `@@index([userId, readAt, createdAt])` | Recipient user |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Optional workspace context |
| `category` | `category` | `VarChar(50)` | No | — | — | Alert category |
| `title` | `title` | `VarChar(255)` | No | — | — | Notification headline |
| `subtitle` | `subtitle` | `Text` | No | — | — | Notification body text |
| `read_at` | `readAt` | `DateTime` | Yes | `null` | `@@index([userId, readAt, createdAt])` | `null` = unread |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | Indexed | Creation timestamp |

#### 37. `support_tickets` (Prisma Model: `SupportTicket`)
User support requests linked optionally to failing deployments and triaged by Super Admins.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Ticket UUID |
| `organization_id` | `organizationId` | `UUID / String` | Yes | `null` | `@@index([organizationId, createdAt])` | Workspace context |
| `user_id` | `userId` | `UUID / String` | No | — | — | Submitter user ID |
| `subject` | `subject` | `VarChar(200)` | No | — | — | Ticket title |
| `description` | `description` | `Text` | No | — | — | Issue details |
| `deployment_id` | `deploymentId` | `VarChar(100)` | Yes | `null` | — | Optional linked deployment ID |
| `priority` | `priority` | `VarChar(20)` | No | `'NORMAL'` | — | Priority tier |
| `status` | `status` | `VarChar(30)` | No | `'OPEN'` | — | Ticket status (e.g., `OPEN`, `RESOLVED`) |
| `resolution_note` | `resolutionNote` | `Text` | Yes | `null` | — | Admin resolution response |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([organizationId, createdAt])` | Opened timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `now()` / `@updatedAt` | — | Last response/update timestamp |

#### 38. `platform_announcements` (Prisma Model: `PlatformAnnouncement`)
Global banners published by `SUPER_ADMIN` with scheduling windows.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `id` | `id` | `UUID / String` | No | `uuid()` | PK | Announcement UUID |
| `title` | `title` | `VarChar(200)` | No | — | — | Banner title |
| `message` | `message` | `Text` | No | — | — | Banner body |
| `severity` | `severity` | `VarChar(20)` | No | `'INFO'` | — | Banner severity (`INFO`, `WARNING`, `CRITICAL`) |
| `active` | `active` | `Boolean` | No | `true` | `@@index([active, createdAt])` | Visibility toggle |
| `starts_at` | `startsAt` | `DateTime` | Yes | `null` | — | Optional publish start time |
| `ends_at` | `endsAt` | `DateTime` | Yes | `null` | — | Optional auto-expiry time |
| `created_by_id` | `createdById` | `UUID / String` | Yes | `null` | — | Publishing `SUPER_ADMIN` user ID |
| `created_at` | `createdAt` | `DateTime` | No | `now()` | `@@index([active, createdAt])` | Creation timestamp |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Update timestamp |

#### 39. `system_settings` (Prisma Model: `SystemSetting`)
Key-value global platform settings managed by `SUPER_ADMIN`.

| DB Column | Prisma Field | Type | Nullable | Default | Constraints / Indexes | Purpose & Logic |
|---|---|---|---|---|---|---|
| `key` | `key` | `VarChar(100)` | No | — | PK | Setting key (`signupsEnabled`, `maintenanceMode`, etc.) |
| `value` | `value` | `Json` | No | — | — | Typed JSON configuration value |
| `description` | `description` | `VarChar(255)` | Yes | `null` | — | Admin help description |
| `updated_by_id` | `updatedById` | `UUID / String` | Yes | `null` | — | Last modifying `SUPER_ADMIN` ID |
| `updated_at` | `updatedAt` | `DateTime` | No | `@updatedAt` | — | Last modification timestamp |

---

## 4. Database Business Logic & Operational Flows

### 4.1 Workspace Multi-Tenancy & RBAC
- Every workspace request carries an active organization context (validated against `organization_members` in `OrgRoleGuard`), enforcing:
  - **`VIEWER`:** Read-only across projects, logs, analytics, billing, and platform views.
  - **`DEVELOPER`:** Can deploy, manage env vars, domains, databases, storage, and platform tools.
  - **`OWNER`:** Full workspace administration (team invites/roles, org webhook/2FA settings, billing checkout/cancellation, org deletion).
- `organizations.require_2fa = true` causes `OrgRoleGuard` to deny non-2FA users access to organization resources.

### 4.2 Database-to-Project Attachment Logic
- `database_instances` belong to a workspace (`organizations.id`), not a single project.
- Calling `attachToProject` ([databases.service.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/databases/databases.service.ts#L1318-L1350)) decrypts the database's `internal_connection_string` and upserts `REDIS_URL` (for `REDIS`) or `DATABASE_URL` (for `POSTGRES`/`MYSQL`/`MONGODB`) into `environment_variables` for that project, allowing one database instance to be shared across multiple projects in the same workspace.

### 4.3 Quota & Billing Enforcement
- Before creating or scaling resources, [billing.service.ts](file:///c:/Users/Hp/Projects/ethiocloud/apps/api/src/billing/billing.service.ts) counts workspace rows against the workspace `Subscription`'s `Plan`:
  - `projects` count ≤ `plans.max_projects`
  - `database_instances` count ≤ `plans.max_databases`
  - Sum of `storage_buckets.size_mb` ≤ `plans.max_storage_mb`
  - Project/DB `cpu_limit` ≤ `plans.max_cpu` and `memory_limit_mb` ≤ `plans.max_memory_mb`
- On paid checkout (`CHAPA` or `TELEBIRR`), `payment_transactions` guarantees idempotency via `tx_ref @unique`; successful webhook verification transitions `subscriptions.plan_id`, `status = 'ACTIVE'`, and period timestamps. Failed renewals set `PAST_DUE` with `grace_period_ends_at` (default 3 days via `BILLING_GRACE_DAYS`), after which an automated reconciliation job downgrades expired grace-period subscriptions back to `'free'`.

### 4.4 Cascade & Restrictive Foreign-Key Matrix
- **Cascade Delete (`onDelete: Cascade`):**
  - `users` → `refresh_tokens`, `oauth_accounts`, `organization_members`, `database_instances` (→ `database_backups`), `storage_buckets`, `subscriptions`, `payment_transactions`, `api_keys`
  - `organizations` → `organization_members`, `organization_invitations`, `subscriptions`, `api_keys`
  - `projects` → `deployments`, `environment_variables`, `custom_domains`, `container_metrics`, `project_page_views`, `project_web_vitals`, `project_firewall_configs`
- **Set Null (`onDelete: SetNull`):**
  - `organizations` → `payment_transactions.organization_id` (preserves financial transaction ledger)
- **No Cascade (Explicit Service Cleanup Required):**
  - `organizations.owner_id` → `users.id`
  - `projects.owner_id` → `users.id`
  - `projects.organization_id` → `organizations.id`
  - `database_instances.organization_id` → `organizations.id`
  - `storage_buckets.organization_id` → `organizations.id`
  - `subscriptions.plan_id` / `payment_transactions.plan_id` → `plans.id`

---

## 5. Prisma Migration History

| Migration Folder | Purpose |
|---|---|
| `20260714134113_init_database` | Initial PostgreSQL schema baseline |
| `20261215103000_deployment_runtime_enhancements` | Archive uploads (`source_type`, `archive_key`), project archiving (`archived_at`), `tags`, multi-replica scaling (`replicas`, `min_replicas`, `max_replicas`, `container_ids`) |
| `20261215123000_billing_grace_and_cancel` | Subscription cancellation (`cancelled_at`) and automated grace period (`grace_period_ends_at`) |
| `20261218140000_security_fixes_2fa_env_audit` | TOTP 2FA fields, environment-scoped `environment_variables` unique constraint, `refresh_tokens` & `audit_logs` IP/User-Agent tracking |
| `20261219100000_super_admin_srs_3_16` | Super Admin `platform_announcements`, `system_settings`, and SRS 3.16 updates |
