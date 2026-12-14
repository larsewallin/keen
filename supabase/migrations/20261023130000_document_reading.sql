-- 20261023130000_document_reading.sql
-- Keen (project "file-credit"), the any-format reader's storage (build PR 4; docs/ws3-any-format-step0-2026-10.md
-- sections 3 and 4; owner's answers 2026-10-22). Rollback: supabase/rollbacks/20261023130000_document_reading.rollback.sql
-- Needs 20261022130000_statement_uploads.sql and 20261023120000_ai_calls.sql.
--
-- Adds only: one new table with its trigger and policy, four new nullable columns on statement_uploads, three of its
-- checks widened (each dropped and added again wider in the same transaction), and file_test_cleanup() extended. No column is dropped or rewritten; every existing row stays valid
-- as it is (kind 'template', the new columns null).
--
--   statement_uploads   (existing) gains the document upload: kind 'document' besides 'template'; the media types of
--                       the formats the reader will take (PDF now; images, CSV and Word in later PRs); 25 MB; who is
--                       uploading (their relationship to the company, and its free text for "other"), where the
--                       document came from, and the answers given with it (bankruptcy and going concern, each yes / no /
--                       unknown with its source). Still append-only.
--   statement_extractions   one row per reading of an uploaded document: the model, the instructions' version, the
--                       pages read, the proposal (template values, and per line its cited figures, their verification
--                       and flags), the document's SHA-256, the calls and usage, who asked for it and when. A second
--                       reading is a new row; a correction is the user's, on the file, never an edit here; the score
--                       cites the extraction it was confirmed from. Append-only (trigger, service role included), with
--                       one exception, used only by a removal on request (20261023140000_document_removals.sql): the
--                       copied text (page_text) set to null, every other column unchanged (owner, 2026-10-22).
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing.

ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_media_type_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_media_type_check CHECK (media_type IN (
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/pdf', 'image/png', 'image/jpeg', 'image/heic',
  'text/csv', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_bytes_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_bytes_check CHECK (bytes > 0 AND bytes <= 26214400);
ALTER TABLE public.statement_uploads DROP CONSTRAINT statement_uploads_kind_check;
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_kind_check CHECK (kind IN ('template', 'document'));
-- the template keeps its own media type and size (5 MB)
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_template_check CHECK (kind <> 'template' OR
  (media_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' AND bytes <= 5242880));

ALTER TABLE public.statement_uploads ADD COLUMN uploader_relationship text
  CHECK (uploader_relationship IS NULL OR uploader_relationship IN ('company', 'accountant', 'supplier', 'insurer', 'lender', 'other'));
ALTER TABLE public.statement_uploads ADD COLUMN uploader_relationship_other text
  CHECK (uploader_relationship_other IS NULL OR length(trim(uploader_relationship_other)) BETWEEN 1 AND 200);
ALTER TABLE public.statement_uploads ADD COLUMN document_source text
  CHECK (document_source IS NULL OR document_source IN ('company', 'public-filing', 'other'));
ALTER TABLE public.statement_uploads ADD COLUMN answers jsonb
  CHECK (answers IS NULL OR jsonb_typeof(answers) = 'object');
-- a document upload says who uploaded it and where it came from; "other" carries its text
ALTER TABLE public.statement_uploads ADD CONSTRAINT statement_uploads_document_check CHECK (kind <> 'document' OR
  (uploader_relationship IS NOT NULL AND document_source IS NOT NULL AND (uploader_relationship <> 'other' OR uploader_relationship_other IS NOT NULL)));

CREATE TABLE public.statement_extractions (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  extraction_id    uuid NOT NULL UNIQUE,
  upload_id        uuid NOT NULL REFERENCES public.statement_uploads(upload_id),
  org_id           uuid NOT NULL REFERENCES public.organisations(id),
  model            text NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
  prompt_version   text NOT NULL CHECK (length(prompt_version) BETWEEN 1 AND 40),
  pages_total      integer NOT NULL CHECK (pages_total > 0),
  pages_sent       integer[] NOT NULL,
  selection        jsonb NOT NULL CHECK (jsonb_typeof(selection) = 'object'),
  template         jsonb NOT NULL CHECK (jsonb_typeof(template) = 'object'),
  lines            jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'object'),
  checks           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(checks) = 'object'),
  page_text        jsonb CHECK (page_text IS NULL OR jsonb_typeof(page_text) = 'object'),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  calls            integer NOT NULL CHECK (calls >= 1),
  usage            jsonb NOT NULL CHECK (jsonb_typeof(usage) = 'object'),
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (octet_length(lines::text) <= 2000000 AND octet_length(template::text) <= 500000)
);
CREATE INDEX statement_extractions_upload_idx ON public.statement_extractions (upload_id, id);
CREATE INDEX statement_extractions_org_idx ON public.statement_extractions (org_id, id);

-- the reading belongs to the upload's organisation and document
CREATE FUNCTION public.statement_extraction_matches_upload()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.statement_uploads u WHERE u.upload_id = NEW.upload_id AND u.org_id = NEW.org_id AND u.sha256 = NEW.sha256 AND u.kind = 'document') THEN
    RAISE EXCEPTION 'statement_extractions: the reading must name a document upload of the same organisation and SHA-256' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER statement_extractions_match BEFORE INSERT ON public.statement_extractions FOR EACH ROW EXECUTE FUNCTION public.statement_extraction_matches_upload();
-- append-only as forbid_evidence_change(), except that a removal on request may set page_text to null and nothing else:
-- the transaction must carry file.document_removal = 'on', which only document_removal_clear_text() sets, after checking
-- the removal is recorded (20261023140000_document_removals.sql)
CREATE FUNCTION public.statement_extraction_append_only()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce(current_setting('file.document_removal', true), '') = 'on'
     AND NEW.page_text IS NULL AND (to_jsonb(NEW) - 'page_text') = (to_jsonb(OLD) - 'page_text') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%: append-only (% is not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER statement_extractions_append_only BEFORE UPDATE OR DELETE ON public.statement_extractions FOR EACH ROW EXECUTE FUNCTION public.statement_extraction_append_only();

ALTER TABLE public.statement_extractions ENABLE ROW LEVEL SECURITY;
CREATE POLICY statement_extractions_read ON public.statement_extractions FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.statement_extractions FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.statement_extractions FROM authenticated;

-- file_test_cleanup(): as in 20261023120000_ai_calls.sql, and the readings of the test organisations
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
