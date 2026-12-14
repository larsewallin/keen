-- Rollback of 20261019130000_beta_access_requests.sql.
--
-- WARNING: this removes the beta_access_requests table and every request in it (emails people sent to ask for access).
-- Run it only right after the migration, before any request has arrived. Once requests exist, take a data export first
-- (supabase/README.md) and answer or record them before dropping the table.

BEGIN;

DROP TABLE IF EXISTS public.beta_access_requests;

COMMIT;
