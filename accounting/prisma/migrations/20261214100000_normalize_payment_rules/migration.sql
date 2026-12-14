BEGIN;
SET LOCAL app.bypass_rls = 'on';

-- Zero previously disabled each rule even for accounts with a positive override.
UPDATE "Currency"
SET settings = jsonb_set(settings, '{defaultAcceptPaymentsAfter}', 'false')
WHERE settings -> 'defaultAcceptPaymentsAfter' = '0'::jsonb;

UPDATE "Currency"
SET settings = jsonb_set(settings, '{defaultOnPaymentCreditLimit}', 'false')
WHERE settings -> 'defaultOnPaymentCreditLimit' = '0'::jsonb;

COMMIT;
