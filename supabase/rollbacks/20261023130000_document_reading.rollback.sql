-- Rollback of 20261023130000_document_reading.sql.
--
-- WARNING: this removes the statement_extractions table (every reading of an uploaded document) and the uploader
-- columns of statement_uploads. Run it only right after the migration, before any document is uploaded or read. Once
-- documents exist, take a data export first (supabase/README.md) and write a forward migration instead: files opened
-- from a document cite their extraction, and a document upload row cannot satisfy the old checks.
--
-- Revert the app first, or keep FILE_PDF_READ off.

BEGIN;

DROP POLICY IF EXISTS statement_extractions_read ON public.statement_extractions;
DROP TRIGGER IF EXISTS statement_extractions_append_only ON public.statement_extractions;
DROP TRIGGER IF EXISTS statement_extractions_match ON public.statement_extractions;
DROP TABLE IF EXISTS public.statement_extractions;
DROP FUNCTION IF EXISTS public.statement_extraction_matches_upload();
DROP FUNCTION IF EXISTS public.statement_extraction_append_only();

ALTER TABLE public.statement_uploads DROP CONSTRAINT IF EXISTS statement_uploads_document_check;
ALTER TABLE public.statement_uploads DROP COLUMN IF EXISTS answers;
ALTER TABLE public.statement_uploads DROP COLUMN IF EXISTS document_source;
ALTER TABLE public.statement_uploads DROP COLUMN IF EXISTS uploader_relationship_other;
ALTER TABLE public.statement_uploads DROP COLUMN IF EXISTS uploader_relationship;
ALTER TABLE public.statement_uploads DROP CONSTRAINT IF EXISTS statement_uploads_template_check;
ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_kind_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_kind_check CHECK (kind IN ('template'));
ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_bytes_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_bytes_check CHECK (bytes > 0 AND bytes <= 5242880);
ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_media_type_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_media_type_check CHECK (media_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

-- file_test_cleanup() as in 20261023120000_ai_calls.sql (without the statement_extractions line)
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
