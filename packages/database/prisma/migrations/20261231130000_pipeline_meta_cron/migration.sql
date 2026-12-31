-- Pipeline job meta moves from disk-only run.json into Postgres, and
-- pipelines gain real cron scheduling (5-field, Africa/Addis_Ababa).
-- All columns nullable: pre-existing rows keep working via the disk
-- run.json fallback until they age out under retention pruning.
ALTER TABLE "durable_pipelines" ADD COLUMN "job_type" VARCHAR(40);
ALTER TABLE "durable_pipelines" ADD COLUMN "target_id" VARCHAR(500);
ALTER TABLE "durable_pipelines" ADD COLUMN "config" JSONB;
ALTER TABLE "durable_pipelines" ADD COLUMN "result" JSONB;
ALTER TABLE "durable_pipelines" ADD COLUMN "schedule_cron" VARCHAR(120);
ALTER TABLE "durable_pipelines" ADD COLUMN "next_run_at" TIMESTAMP(3);
ALTER TABLE "durable_pipelines" ADD COLUMN "last_run_at" TIMESTAMP(3);

CREATE INDEX "durable_pipelines_next_run_at_idx" ON "durable_pipelines"("next_run_at");
