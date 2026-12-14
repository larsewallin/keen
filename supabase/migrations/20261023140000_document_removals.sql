-- 20261023140000_document_removals.sql
-- Keen (project "file-credit"), the any-format reader, removal on request (build PR 8; docs/ws3-any-format-step0-2026-10.md
-- section 4). Rollback: supabase/rollbacks/20261023140000_document_removals.rollback.sql
-- Needs 20261023130000_document_reading.sql.
--
-- Adds only: one new table with its trigger and policy, one function for the server (the readings' copied text cleared),
-- and file_test_cleanup() extended. No existing table or column is changed.
--
--   statement_upload_removals   a removal of an uploaded document (or workbook) at the organisation's request, made by
--                       the owner's script (scripts/file-admin.mjs document-remove; never an API operation): who, when,
--                       why. One removal per upload. Append-only. A removal deletes the original document (the object,
--                       from the bucket) and the readings' copied text (owner, 2026-10-22); it keeps the upload row (the
--                       SHA-256), and the readings' confirmed figures and page citations, on which a Signed score rests.
--                       The legal review may revisit this.
--   document_removal_clear_text(org, upload)   sets statement_extractions.page_text (the page text, a scan's
--                       transcription) to null on every reading of a removed upload, and nothing else; refused unless
--                       the removal is recorded. The service role only.
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing.

CREATE TABLE public.statement_upload_removals (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  upload_id    uuid NOT NULL UNIQUE REFERENCES public.statement_uploads(upload_id),
  org_id       uuid NOT NULL REFERENCES public.organisations(id),
  reason       text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  removed_by   text NOT NULL CHECK (length(trim(removed_by)) BETWEEN 1 AND 200),
  removed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX statement_upload_removals_org_idx ON public.statement_upload_removals (org_id, id);

-- the removal belongs to the upload's organisation
CREATE FUNCTION public.statement_upload_removal_matches()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.statement_uploads u WHERE u.upload_id = NEW.upload_id AND u.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'statement_upload_removals: the removal must name an upload of the same organisation' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER statement_upload_removals_match BEFORE INSERT ON public.statement_upload_removals FOR EACH ROW EXECUTE FUNCTION public.statement_upload_removal_matches();
CREATE TRIGGER statement_upload_removals_append_only BEFORE UPDATE OR DELETE ON public.statement_upload_removals FOR EACH ROW EXECUTE FUNCTION public.forbid_evidence_change();

ALTER TABLE public.statement_upload_removals ENABLE ROW LEVEL SECURITY;
CREATE POLICY statement_upload_removals_read ON public.statement_upload_removals FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.statement_upload_removals FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.statement_upload_removals FROM authenticated;

-- the readings' copied text of a removed upload: the only update statement_extraction_append_only() allows
CREATE FUNCTION public.document_removal_clear_text(p_org uuid, p_upload uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.statement_upload_removals r WHERE r.upload_id = p_upload AND r.org_id = p_org) THEN
    RAISE EXCEPTION 'document_removal_clear_text: the upload has no recorded removal' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('file.document_removal', 'on', true);
  UPDATE public.statement_extractions SET page_text = NULL WHERE upload_id = p_upload AND org_id = p_org AND page_text IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('file.document_removal', 'off', true);
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.document_removal_clear_text(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.document_removal_clear_text(uuid, uuid) TO service_role;

-- file_test_cleanup(): as in 20261023130000_document_reading.sql, and the removals of the test organisations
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
  DELETE FROM public.statement_upload_removals WHERE org_id = ANY (p_orgs);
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
