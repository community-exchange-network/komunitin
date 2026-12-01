BEGIN;
SET LOCAL app.bypass_rls = 'on';

-- A missing default and a numeric zero both meant unlimited before zero became a cap.
UPDATE "Currency"
SET settings = jsonb_set(COALESCE(NULLIF(settings, 'null'), '{}'), '{defaultInitialMaximumBalance}', 'false')
WHERE settings -> 'defaultInitialMaximumBalance' IS NULL
   OR settings -> 'defaultInitialMaximumBalance' = '0'::jsonb;

COMMIT;
