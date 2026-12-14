-- Rollback of 20261013120000_file_initial.sql.
--
-- WARNING: this removes File's tables and everything in them (organisations, memberships, files, their version
-- history, shares, the audit log and the SEC cache). It is safe only while the project holds no data that matters,
-- i.e. right after the migration, before real files are imported. Once real data exists, do not run it: take a data
-- export first (supabase/README.md) and write a forward migration instead. Auth users (auth.users) are not touched.

BEGIN;

DROP POLICY IF EXISTS audit_log_read     ON public.audit_log;
DROP POLICY IF EXISTS file_shares_read   ON public.file_shares;
DROP POLICY IF EXISTS file_versions_read ON public.file_versions;
DROP POLICY IF EXISTS files_read         ON public.files;
DROP POLICY IF EXISTS app_admins_read    ON public.app_admins;
DROP POLICY IF EXISTS members_read       ON public.members;
DROP POLICY IF EXISTS organisations_read ON public.organisations;

DROP TRIGGER IF EXISTS audit_log_append_only     ON public.audit_log;
DROP TRIGGER IF EXISTS file_versions_append_only ON public.file_versions;
DROP TRIGGER IF EXISTS files_no_delete           ON public.files;
DROP TRIGGER IF EXISTS organisations_is_test_fixed ON public.organisations;
DROP FUNCTION IF EXISTS public.file_test_cleanup(uuid[]);
DROP FUNCTION IF EXISTS public.forbid_audit_change();
DROP FUNCTION IF EXISTS public.forbid_version_change();
DROP FUNCTION IF EXISTS public.forbid_files_delete();
DROP FUNCTION IF EXISTS public.in_test_cleanup();
DROP FUNCTION IF EXISTS public.forbid_is_test_change();

DROP FUNCTION IF EXISTS public.take_sec_token(double precision, double precision);
DROP FUNCTION IF EXISTS public.is_org_member(uuid);

DROP TABLE IF EXISTS public.sec_rate;
DROP TABLE IF EXISTS public.sec_cache;
DROP TABLE IF EXISTS public.audit_log;
DROP TABLE IF EXISTS public.file_shares;
DROP TABLE IF EXISTS public.file_versions;
DROP TABLE IF EXISTS public.files;
DROP TABLE IF EXISTS public.app_admins;
DROP TABLE IF EXISTS public.members;
DROP TABLE IF EXISTS public.organisations;

-- Remove the migration's entry so `supabase db push` would apply it again.
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261013120000';

COMMIT;
