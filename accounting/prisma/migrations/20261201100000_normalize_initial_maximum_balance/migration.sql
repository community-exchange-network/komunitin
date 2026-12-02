BEGIN;
SET LOCAL app.bypass_rls = 'on';

-- Normalize false as unlimited for defaultInitialMaximumBalance (was also null and 0).
UPDATE "Currency"
SET settings = jsonb_set(COALESCE(NULLIF(settings, 'null'), '{}'), '{defaultInitialMaximumBalance}', 'false')
WHERE settings ->> 'defaultInitialMaximumBalance' IS NULL
   OR settings -> 'defaultInitialMaximumBalance' = '0'::jsonb;

-- Normalize null as unlimited for maximumBalance (was also 0)
UPDATE "Account"
SET "maximumBalance" = NULL
WHERE "maximumBalance" = 0;

COMMIT;
