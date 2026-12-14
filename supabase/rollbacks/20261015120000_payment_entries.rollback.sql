-- Rollback of 20261015120000_payment_entries.sql.
--
-- WARNING: this removes the payment_entries table and every payment entry in it (users' own payment experience,
-- with its full version history). Run it only right after the migration, before anyone has entered payment
-- experience. Once real entries exist, do not run it: take a data export first (supabase/README.md) and write a
-- forward migration instead. Signed scores keep the { entry_id, version } pairs they counted, so their recompute would
-- fail without the table.

BEGIN;

DROP POLICY IF EXISTS payment_entries_read ON public.payment_entries;
DROP TRIGGER IF EXISTS payment_entries_append_only ON public.payment_entries;
DROP TABLE IF EXISTS public.payment_entries;
DROP FUNCTION IF EXISTS public.forbid_payment_entry_change();

-- file_test_cleanup() as in 20261013120000_file_initial.sql (without the payment_entries line)
CREATE OR REPLACE FUNCTION public.file_test_cleanup(p_orgs uuid[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  n_files integer;
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(p_orgs) AS g(id) LEFT JOIN public.organisations o ON o.id = g.id WHERE o.id IS NULL OR NOT o.is_test) THEN
    RAISE EXCEPTION 'file_test_cleanup: only existing test organisations (is_test) can be cleaned up';
  END IF;
  PERFORM set_config('file.test_cleanup', 'on', true);
  SELECT count(*) INTO n_files FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.audit_log WHERE org_id = ANY (p_orgs) OR file_id IN (SELECT file_id FROM public.files WHERE org_id = ANY (p_orgs));
  DELETE FROM public.file_shares WHERE file_id IN (SELECT file_id FROM public.files WHERE org_id = ANY (p_orgs));
  DELETE FROM public.file_versions WHERE file_id IN (SELECT file_id FROM public.files WHERE org_id = ANY (p_orgs));
  DELETE FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.members WHERE org_id = ANY (p_orgs);
  DELETE FROM public.organisations WHERE id = ANY (p_orgs);
  PERFORM set_config('file.test_cleanup', 'off', true);
  RETURN jsonb_build_object('organisations', cardinality(p_orgs), 'files', n_files);
END;
$$;
REVOKE ALL ON FUNCTION public.file_test_cleanup(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_test_cleanup(uuid[]) TO service_role;

COMMIT;
