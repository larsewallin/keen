-- 20261022130000_statement_uploads.sql
-- Keen (project "file-credit"), Workstream 3 release 1, the upload route (docs/ws3-upload-step0-2026-10.md section 5;
-- docs/ws3-upload-route-2026-10.md). Rollback: supabase/rollbacks/20261022130000_statement_uploads.rollback.sql
-- Needs 20261021120000_evidence.sql (the private bucket "evidence", which uploads share: owner, 2026-10-21, question 9).
--
-- Adds only: one new table with its trigger and policy, and file_test_cleanup() extended. No existing table or column
-- is changed.
--
--   statement_uploads   one row per uploaded statements workbook (the Excel template), written by the server after it
--                       read the object back and checked it: the organisation, the path, the SHA-256, the size, the
--                       media type, the original name, the kind ('template'; the PDF path adds 'pdf' later), the
--                       template version, who uploaded it and when. Objects at {org_id}/uploads/{upload_id} in the
--                       evidence bucket. A file opened from an upload names it on its record (upload.uploadId), so
--                       file_versions never copies the workbook. Append-only (trigger, service role included).
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing.

CREATE TABLE public.statement_uploads (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  upload_id         uuid NOT NULL UNIQUE,
  org_id            uuid NOT NULL REFERENCES public.organisations(id),
  storage_path      text NOT NULL UNIQUE,
  sha256            text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes             integer NOT NULL CHECK (bytes > 0 AND bytes <= 5242880),
  media_type        text NOT NULL CHECK (media_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  original_name     text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 200),
  kind              text NOT NULL CHECK (kind IN ('template')),
  template_version  text CHECK (template_version IS NULL OR length(template_version) BETWEEN 1 AND 40),
  uploaded_by       uuid,
  uploaded_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path = org_id::text || '/uploads/' || upload_id::text)
);
CREATE INDEX statement_uploads_org_idx ON public.statement_uploads (org_id, id);

-- append-only, as evidence_documents (forbid_evidence_change() names the table in its message and lets only
-- file_test_cleanup() delete a test organisation's rows)
CREATE TRIGGER statement_uploads_append_only BEFORE UPDATE OR DELETE ON public.statement_uploads FOR EACH ROW EXECUTE FUNCTION public.forbid_evidence_change();

ALTER TABLE public.statement_uploads ENABLE ROW LEVEL SECURITY;
CREATE POLICY statement_uploads_read ON public.statement_uploads FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.statement_uploads FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.statement_uploads FROM authenticated;

-- file_test_cleanup(): as in 20261021120000_evidence.sql, and the statement uploads of the test organisations. The live
-- test deletes its test objects from the bucket through the Storage API first.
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
  DELETE FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.members WHERE org_id = ANY (p_orgs);
  DELETE FROM public.organisations WHERE id = ANY (p_orgs);
  PERFORM set_config('file.test_cleanup', 'off', true);
  RETURN jsonb_build_object('organisations', cardinality(p_orgs), 'files', n_files);
END;
$$;
REVOKE ALL ON FUNCTION public.file_test_cleanup(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_test_cleanup(uuid[]) TO service_role;
