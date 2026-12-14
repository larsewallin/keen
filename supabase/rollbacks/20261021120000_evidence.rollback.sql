-- Rollback of 20261021120000_evidence.sql.
--
-- WARNING: this removes the evidence_documents and evidence_removals tables, with every document's hash and every
-- removal record. Run it only right after the migration, before any document is attached. Once documents exist, take a
-- data export first (supabase/README.md), keep the bucket's objects, and write a forward migration instead: the entries
-- in files.record cite these rows by evidence_id and hash.
--
-- Revert the app first (the server would otherwise call tables that are gone), or switch FILE_EVIDENCE off.
--
-- The bucket: Supabase refuses to delete a bucket that still holds objects, and objects are deleted through the Storage
-- API, not SQL. Before running this file, empty the bucket "evidence" (dashboard: Storage, evidence, select all,
-- delete), then delete the bucket in the dashboard. This file does not touch storage.

BEGIN;

DROP POLICY IF EXISTS evidence_removals_read ON public.evidence_removals;
DROP POLICY IF EXISTS evidence_documents_read ON public.evidence_documents;
DROP TRIGGER IF EXISTS evidence_removals_append_only ON public.evidence_removals;
DROP TRIGGER IF EXISTS evidence_documents_append_only ON public.evidence_documents;
DROP TABLE IF EXISTS public.evidence_removals;
DROP TABLE IF EXISTS public.evidence_documents;
DROP FUNCTION IF EXISTS public.forbid_evidence_change();

-- file_test_cleanup() as in 20261019120000_file_feedback.sql (without the evidence lines)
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
  DELETE FROM public.payment_entries WHERE org_id = ANY (p_orgs);
  DELETE FROM public.file_feedback WHERE org_id = ANY (p_orgs);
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
