-- Semay Copilot chat history: per-user, per-workspace, tenant-isolated.
-- Retention is enforced in the API (latest 100 messages, max 90 days).
CREATE TABLE "copilot_messages" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "role" VARCHAR(20) NOT NULL,
    "content" TEXT NOT NULL,
    "kind" VARCHAR(30) NOT NULL DEFAULT 'data',
    "sources" JSONB,
    "actions" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "copilot_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "copilot_messages_user_id_organization_id_created_at_idx"
    ON "copilot_messages" ("user_id", "organization_id", "created_at");
