-- Human-readable project label; may repeat across organizations.
-- Project.name remains the globally-unique subdomain slug.
ALTER TABLE "projects" ADD COLUMN "display_name" VARCHAR(150);
