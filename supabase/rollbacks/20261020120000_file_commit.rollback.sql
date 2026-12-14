-- Rollback of 20261020120000_file_commit.sql.
--
-- Removes the function only; no data is touched (every row it wrote stays: files, file_versions, audit_log,
-- payment_entries). ORDER MATTERS: the server calls file_commit() for every save, so first deploy a build without it
-- (revert the app change of the same PR), then run this. Run with the database password in your own terminal.

BEGIN;

DROP FUNCTION IF EXISTS public.file_commit(uuid, uuid, text, jsonb, jsonb, jsonb);

COMMIT;
