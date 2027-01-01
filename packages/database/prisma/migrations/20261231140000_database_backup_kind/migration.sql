-- Distinguish user-created snapshots from automatic scheduled ones so
-- scheduled-backup retention never deletes manual restore points.
-- Existing rows are treated as manual (kept until the owner deletes them).
ALTER TABLE "database_backups" ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'manual';
