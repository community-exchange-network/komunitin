BEGIN;

ALTER TABLE "Group" ALTER COLUMN "contacts" SET DEFAULT '[]'::jsonb;

-- Backfill every tenant, including groups with a stored JSON null.
SET LOCAL app.bypass_rls = 'on';
UPDATE "Group" SET "contacts" = '[]'::jsonb
WHERE "contacts" IS NULL OR "contacts" = 'null'::jsonb;

ALTER TABLE "Group" ALTER COLUMN "contacts" SET NOT NULL;

COMMIT;
