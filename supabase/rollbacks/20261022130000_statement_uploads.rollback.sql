-- Rollback of 20261022130000_statement_uploads.sql.
--
-- WARNING: this removes the statement_uploads table, with every uploaded workbook's hash. Run it only right after the
-- migration, before any upload is recorded. Once uploads exist, take a data export first (supabase/README.md), keep the
-- bucket's objects under {org_id}/uploads/, and write a forward migration instead: files opened from an upload name it
-- on their record (upload.uploadId).
--
-- Revert the app first, or keep FILE_UPLOADS off (the server would otherwise write to a table that is gone).
-- The objects: uploads share the evidence bucket; this file does not touch storage (objects are deleted through the
-- Storage API, not SQL).

BEGIN;

DROP POLICY IF EXISTS statement_uploads_read ON public.statement_uploads;
DROP TRIGGER IF EXISTS statement_uploads_append_only ON public.statement_uploads;
DROP TABLE IF EXISTS public.statement_uploads;

-- file_test_cleanup() as in 20261021120000_evidence.sql (without the statement_uploads line)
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
