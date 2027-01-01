-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "last_name" VARCHAR(100) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "password_hash" TEXT,
    "avatar_url" TEXT,
    "default_organization_id" VARCHAR(100),
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "two_factor_secret" TEXT,
    "two_factor_backup_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_totp_step" INTEGER,
    "role" VARCHAR(50) NOT NULL,
    "status" VARCHAR(50) NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" VARCHAR(255) NOT NULL,
    "user_agent" VARCHAR(255),
    "ip_address" VARCHAR(64),
    "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "provider_account_id" VARCHAR(255) NOT NULL,
    "access_token" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "oauth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_tokens" (
    "id" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "token" VARCHAR(255) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "token" VARCHAR(255) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "slug" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "logo_url" TEXT,
    "require_2fa" BOOLEAN NOT NULL DEFAULT false,
    "monthly_spend_cap_etb" INTEGER,
    "spend_guard_auto_pause" BOOLEAN NOT NULL DEFAULT true,
    "webhook_url" TEXT,
    "webhook_events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" VARCHAR(50) NOT NULL DEFAULT 'DEVELOPER',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_invitations" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "role" VARCHAR(50) NOT NULL DEFAULT 'DEVELOPER',
    "token" VARCHAR(150) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(150) NOT NULL,
    "framework" VARCHAR(50) NOT NULL,
    "app_type" VARCHAR(50) NOT NULL DEFAULT 'BACKEND',
    "cpu_limit" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "memory_limit_mb" INTEGER NOT NULL DEFAULT 512,
    "port" INTEGER DEFAULT 3000,
    "health_check_path" VARCHAR(255) DEFAULT '/',
    "restart_policy" VARCHAR(50) NOT NULL DEFAULT 'unless-stopped',
    "webhook_secret" VARCHAR(128),
    "container_id" VARCHAR(128),
    "repository_url" VARCHAR(255),
    "repository_id" VARCHAR(100),
    "branch" VARCHAR(100) DEFAULT 'main',
    "build_command" VARCHAR(255),
    "install_command" VARCHAR(255),
    "start_command" VARCHAR(255),
    "output_directory" VARCHAR(255),
    "root_directory" VARCHAR(255),
    "runtime_version" VARCHAR(50) DEFAULT 'node:20',
    "source_type" VARCHAR(30) NOT NULL DEFAULT 'GIT',
    "archive_key" VARCHAR(255),
    "archived_at" TIMESTAMP(3),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "replicas" INTEGER NOT NULL DEFAULT 1,
    "min_replicas" INTEGER NOT NULL DEFAULT 1,
    "max_replicas" INTEGER NOT NULL DEFAULT 5,
    "container_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" VARCHAR(50) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_domains" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "domain" VARCHAR(255) NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "ssl_status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "verification_token" VARCHAR(128) NOT NULL,
    "redirect_to" VARCHAR(255),
    "redirect_status_code" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployments" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "status" VARCHAR(50) NOT NULL,
    "commit_hash" VARCHAR(100),
    "commit_message" TEXT,
    "branch" VARCHAR(100),
    "environment" VARCHAR(50) NOT NULL DEFAULT 'PRODUCTION',
    "pr_number" INTEGER,
    "build_logs" TEXT,
    "failure_reason" TEXT,
    "duration" INTEGER,
    "url" VARCHAR(255),
    "container_id" VARCHAR(128),
    "container_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "image_name" VARCHAR(255),
    "source_type" VARCHAR(30) NOT NULL DEFAULT 'GIT',
    "archive_key" VARCHAR(255),
    "replicas" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "environment_variables" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "key" VARCHAR(255) NOT NULL,
    "value" TEXT NOT NULL,
    "environment" VARCHAR(50) NOT NULL DEFAULT 'ALL',
    "is_secret" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "environment_variables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_instances" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(150) NOT NULL,
    "type" VARCHAR(50) NOT NULL,
    "engine_version" VARCHAR(32),
    "region" VARCHAR(64) NOT NULL DEFAULT 'addis-ababa-1',
    "status" VARCHAR(50) NOT NULL,
    "public_access" BOOLEAN NOT NULL DEFAULT false,
    "host" VARCHAR(255) NOT NULL,
    "port" INTEGER,
    "internal_host" VARCHAR(255),
    "internal_port" INTEGER,
    "db_name" VARCHAR(150) NOT NULL,
    "username" VARCHAR(150) NOT NULL,
    "password" VARCHAR(255) NOT NULL,
    "connection_string" TEXT NOT NULL,
    "internal_connection_string" TEXT,
    "container_id" VARCHAR(128),
    "volume_name" VARCHAR(150),
    "cpu_limit" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "memory_limit_mb" INTEGER NOT NULL DEFAULT 512,
    "storage_used_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "ip_whitelist" TEXT DEFAULT '',
    "access_enforced" BOOLEAN NOT NULL DEFAULT true,
    "last_backup_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "database_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_backups" (
    "id" TEXT NOT NULL,
    "database_id" TEXT NOT NULL,
    "name" VARCHAR(150),
    "status" VARCHAR(50) NOT NULL DEFAULT 'COMPLETED',
    "storage_key" VARCHAR(255) NOT NULL,
    "size_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "database_backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_buckets" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(150) NOT NULL,
    "tier" VARCHAR(50) NOT NULL,
    "size_mb" INTEGER NOT NULL,
    "used_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "access_key" VARCHAR(150) NOT NULL,
    "secret_key" VARCHAR(255) NOT NULL,
    "endpoint_url" VARCHAR(255) NOT NULL,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "storage_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "container_metrics" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "cpu_percent" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "memory_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "memory_limit_mb" INTEGER NOT NULL DEFAULT 512,
    "net_rx_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "net_tx_mb" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "status" VARCHAR(50) NOT NULL DEFAULT 'HEALTHY',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "container_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "price_etb" INTEGER NOT NULL,
    "max_projects" INTEGER NOT NULL,
    "max_memory_mb" INTEGER NOT NULL,
    "max_cpu" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "max_storage_mb" INTEGER NOT NULL,
    "max_databases" INTEGER NOT NULL,
    "max_domains" INTEGER NOT NULL DEFAULT 2,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "plan_id" VARCHAR(50) NOT NULL DEFAULT 'free',
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "provider" VARCHAR(50) NOT NULL DEFAULT 'FREE',
    "current_period_start" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "current_period_end" TIMESTAMP(3),
    "grace_period_ends_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "plan_id" VARCHAR(50) NOT NULL,
    "tx_ref" VARCHAR(150) NOT NULL,
    "amount_etb" INTEGER NOT NULL,
    "currency" VARCHAR(10) NOT NULL DEFAULT 'ETB',
    "provider" VARCHAR(50) NOT NULL DEFAULT 'CHAPA',
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "checkout_url" TEXT,
    "chapa_reference" VARCHAR(150),
    "raw_webhook_payload" TEXT,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "key_prefix" VARCHAR(32) NOT NULL,
    "key_hash" VARCHAR(128) NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "actor_user_id" TEXT,
    "actor_email" VARCHAR(255),
    "category" VARCHAR(50) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "subtitle" TEXT NOT NULL,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(255),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "category" VARCHAR(50) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "subtitle" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_page_views" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "path" VARCHAR(255) NOT NULL,
    "referrer" VARCHAR(255),
    "country" VARCHAR(16) NOT NULL DEFAULT 'ET',
    "visitor_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_page_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_web_vitals" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "path" VARCHAR(255) NOT NULL,
    "lcp" DOUBLE PRECISION,
    "cls" DOUBLE PRECISION,
    "inp" DOUBLE PRECISION,
    "fcp" DOUBLE PRECISION,
    "ttfb" DOUBLE PRECISION,
    "device" VARCHAR(32) DEFAULT 'desktop',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_web_vitals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_firewall_configs" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ddos_protection" BOOLEAN NOT NULL DEFAULT true,
    "block_bots" BOOLEAN NOT NULL DEFAULT false,
    "blocked_ips" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rate_limit_rpm" INTEGER NOT NULL DEFAULT 120,
    "rate_limit_path" VARCHAR(255) NOT NULL DEFAULT '/api/*',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_firewall_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_check_runs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "project_name" VARCHAR(150) NOT NULL,
    "branch" VARCHAR(100) NOT NULL DEFAULT 'main',
    "check_type" VARCHAR(60) NOT NULL,
    "status" VARCHAR(30) NOT NULL,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_check_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_traces" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "project_name" VARCHAR(150) NOT NULL,
    "trace_id" VARCHAR(64) NOT NULL,
    "method" VARCHAR(12) NOT NULL,
    "path" VARCHAR(255) NOT NULL,
    "status_code" INTEGER NOT NULL,
    "total_ms" INTEGER NOT NULL,
    "spans" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_traces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_toggles" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "key" VARCHAR(120) NOT NULL,
    "description" VARCHAR(255),
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "rollout_percent" INTEGER NOT NULL DEFAULT 100,
    "target_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_toggles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_audit_reports" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "project_name" VARCHAR(150) NOT NULL,
    "scan_kind" VARCHAR(40) NOT NULL,
    "severity" VARCHAR(20) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "recommendation" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_audit_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_router_logs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "provider" VARCHAR(60) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "tokens_used" INTEGER NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" VARCHAR(30) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_router_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cloud_pods" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(120) NOT NULL,
    "runtime" VARCHAR(80) NOT NULL DEFAULT 'node:20-alpine',
    "cpu_limit" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "memory_mb" INTEGER NOT NULL DEFAULT 512,
    "container_id" VARCHAR(120),
    "status" VARCHAR(30) NOT NULL DEFAULT 'RUNNING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cloud_pods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "persistent_volumes" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(120) NOT NULL,
    "size_gb" INTEGER NOT NULL DEFAULT 10,
    "mount_path" VARCHAR(200) NOT NULL DEFAULT '/data',
    "host_path" VARCHAR(500),
    "attached_to" VARCHAR(120),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persistent_volumes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "background_workers" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "project_name" VARCHAR(150) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "command" VARCHAR(255) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'RUNNING',
    "pid" INTEGER,
    "restarts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "background_workers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "durable_pipelines" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "name" VARCHAR(150) NOT NULL,
    "status" VARCHAR(30) NOT NULL,
    "steps" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "durable_pipelines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_domain_rules" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "hostname" VARCHAR(255) NOT NULL,
    "formats" TEXT[] DEFAULT ARRAY['webp', 'avif']::TEXT[],
    "max_width" INTEGER NOT NULL DEFAULT 1920,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_domain_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "private_link_configs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "project_id" TEXT NOT NULL,
    "project_name" VARCHAR(150) NOT NULL,
    "static_ip" VARCHAR(64) NOT NULL,
    "vpc_peer_id" VARCHAR(120),
    "webhook_url" VARCHAR(500),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "private_link_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "user_id" TEXT NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "deployment_id" VARCHAR(100),
    "priority" VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_announcements" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "message" TEXT NOT NULL,
    "severity" VARCHAR(20) NOT NULL DEFAULT 'INFO',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "description" VARCHAR(255),
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" TEXT NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "delivery_id" VARCHAR(150) NOT NULL,
    "event" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_accounts_provider_provider_account_id_key" ON "oauth_accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_token_key" ON "verification_tokens"("token");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_email_token_key" ON "verification_tokens"("email", "token");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_key" ON "password_reset_tokens"("token");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organization_id_user_id_key" ON "organization_members"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_invitations_token_key" ON "organization_invitations"("token");

-- CreateIndex
CREATE INDEX "organization_invitations_organization_id_email_idx" ON "organization_invitations"("organization_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "projects_name_key" ON "projects"("name");

-- CreateIndex
CREATE UNIQUE INDEX "custom_domains_domain_key" ON "custom_domains"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "environment_variables_project_id_key_environment_key" ON "environment_variables"("project_id", "key", "environment");

-- CreateIndex
CREATE INDEX "container_metrics_project_id_created_at_idx" ON "container_metrics"("project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_organization_id_key" ON "subscriptions"("organization_id");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_idx" ON "subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_tx_ref_key" ON "payment_transactions"("tx_ref");

-- CreateIndex
CREATE INDEX "payment_transactions_user_id_created_at_idx" ON "payment_transactions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_transactions_organization_id_created_at_idx" ON "payment_transactions"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "api_keys_organization_id_created_at_idx" ON "api_keys"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_category_created_at_idx" ON "audit_logs"("category", "created_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_organization_id_created_at_idx" ON "notifications"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "project_page_views_project_id_created_at_idx" ON "project_page_views"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "project_page_views_project_id_path_created_at_idx" ON "project_page_views"("project_id", "path", "created_at");

-- CreateIndex
CREATE INDEX "project_web_vitals_project_id_created_at_idx" ON "project_web_vitals"("project_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "project_firewall_configs_project_id_key" ON "project_firewall_configs"("project_id");

-- CreateIndex
CREATE INDEX "quality_check_runs_organization_id_created_at_idx" ON "quality_check_runs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "request_traces_organization_id_created_at_idx" ON "request_traces"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "feature_toggles_organization_id_idx" ON "feature_toggles"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "feature_toggles_project_id_key_key" ON "feature_toggles"("project_id", "key");

-- CreateIndex
CREATE INDEX "security_audit_reports_organization_id_created_at_idx" ON "security_audit_reports"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "model_router_logs_organization_id_created_at_idx" ON "model_router_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "cloud_pods_organization_id_idx" ON "cloud_pods"("organization_id");

-- CreateIndex
CREATE INDEX "persistent_volumes_organization_id_idx" ON "persistent_volumes"("organization_id");

-- CreateIndex
CREATE INDEX "background_workers_organization_id_idx" ON "background_workers"("organization_id");

-- CreateIndex
CREATE INDEX "durable_pipelines_organization_id_created_at_idx" ON "durable_pipelines"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "media_domain_rules_organization_id_idx" ON "media_domain_rules"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "private_link_configs_project_id_key" ON "private_link_configs"("project_id");

-- CreateIndex
CREATE INDEX "private_link_configs_organization_id_idx" ON "private_link_configs"("organization_id");

-- CreateIndex
CREATE INDEX "support_tickets_organization_id_created_at_idx" ON "support_tickets"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_announcements_active_created_at_idx" ON "platform_announcements"("active", "created_at");

-- CreateIndex
CREATE INDEX "webhook_deliveries_created_at_idx" ON "webhook_deliveries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_deliveries_provider_delivery_id_key" ON "webhook_deliveries"("provider", "delivery_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_accounts" ADD CONSTRAINT "oauth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_domains" ADD CONSTRAINT "custom_domains_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "environment_variables" ADD CONSTRAINT "environment_variables_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_instances" ADD CONSTRAINT "database_instances_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_instances" ADD CONSTRAINT "database_instances_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_backups" ADD CONSTRAINT "database_backups_database_id_fkey" FOREIGN KEY ("database_id") REFERENCES "database_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_buckets" ADD CONSTRAINT "storage_buckets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_buckets" ADD CONSTRAINT "storage_buckets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "container_metrics" ADD CONSTRAINT "container_metrics_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_page_views" ADD CONSTRAINT "project_page_views_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_web_vitals" ADD CONSTRAINT "project_web_vitals_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_firewall_configs" ADD CONSTRAINT "project_firewall_configs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

