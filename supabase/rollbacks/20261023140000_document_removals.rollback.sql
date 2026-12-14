-- Rollback of 20261023140000_document_removals.sql.
--
-- WARNING: this removes the record of every removal on request (who, when, why). Run it only right after the migration,
-- before any removal is made. Once removals exist, take a data export first (supabase/README.md) and write a forward
-- migration instead: the objects and copied text they removed are gone, and the record is what shows they were removed on
-- request.

BEGIN;

DROP POLICY IF EXISTS statement_upload_removals_read ON public.statement_upload_removals;
DROP TRIGGER IF EXISTS statement_upload_removals_append_only ON public.statement_upload_removals;
DROP TRIGGER IF EXISTS statement_upload_removals_match ON public.statement_upload_removals;
DROP TABLE IF EXISTS public.statement_upload_removals;
DROP FUNCTION IF EXISTS public.document_removal_clear_text(uuid, uuid);
DROP FUNCTION IF EXISTS public.statement_upload_removal_matches();

-- file_test_cleanup() as in 20261023130000_document_reading.sql (without the statement_upload_removals line)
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
  DELETE FROM public.evidence_removals WHERE org_id = ANY (p_orgs);
  DELETE FROM public.evidence_documents WHERE org_id = ANY (p_orgs);
  DELETE FROM public.statement_extractions WHERE org_id = ANY (p_orgs);
  DELETE FROM public.statement_uploads WHERE org_id = ANY (p_orgs);
  DELETE FROM public.ai_calls WHERE org_id = ANY (p_orgs);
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
