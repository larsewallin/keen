-- 20261021120000_evidence.sql
-- Keen (project "file-credit"), Workstream 4 step 3: evidence documents (docs/ws4-governance-step0-2026-10.md section 2,
-- decided 2026-10-20; docs/ws4-evidence-step3-2026-10.md). Rollback: supabase/rollbacks/20261021120000_evidence.rollback.sql
-- Needs 20261020120000_file_commit.sql (Workstream 4 step 1) first: the server cites documents in saves made through
-- file_commit().
--
-- Adds only: one private Storage bucket, two new tables with their triggers and policies, and file_test_cleanup()
-- extended to remove the new tables' rows of test organisations. No existing table or column is changed.
--
--   bucket "evidence"     private (no public URLs), 10 MB per object, PDF / PNG / JPEG / xlsx / CSV only. Objects at
--                         {org_id}/{file_id}/{evidence_id}. No Storage policy for anon or authenticated is created, so
--                         users and visitors can neither list, read nor write objects; only the server (service role)
--                         issues a signed upload URL for one new path and a short-lived signed download URL. Statement
--                         uploads (Workstream 3) will share it (owner, 2026-10-21, question 9) with their own table.
--   evidence_documents    one row per document, written by the server after it read the object back and checked its
--                         size and type: the organisation, the file, the path, the SHA-256, the size, the media type, the
--                         original name, an optional one-line description, who uploaded it and when. Append-only
--                         (trigger, service role included). Entries cite a document by evidence_id and hash, so
--                         file_versions never copies a document.
--   evidence_removals     a removal at the organisation's request (the owner's script): who, when, why. The object is
--                         deleted from the bucket; the evidence_documents row and its hash stay. One per document;
--                         append-only.
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('evidence', 'evidence', false, 10485760, ARRAY[
  'application/pdf', 'image/png', 'image/jpeg',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'
]);

CREATE TABLE public.evidence_documents (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  evidence_id    uuid NOT NULL UNIQUE,
  org_id         uuid NOT NULL REFERENCES public.organisations(id),
  file_id        text NOT NULL REFERENCES public.files(file_id),
  storage_path   text NOT NULL UNIQUE,
  sha256         text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes          integer NOT NULL CHECK (bytes > 0 AND bytes <= 10485760),
  media_type     text NOT NULL CHECK (media_type IN ('application/pdf', 'image/png', 'image/jpeg',
                   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv')),
  original_name  text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 200),
  description    text CHECK (description IS NULL OR length(description) BETWEEN 1 AND 200),
  uploaded_by    uuid,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_path = org_id::text || '/' || file_id || '/' || evidence_id::text)
);
CREATE INDEX evidence_documents_file_idx ON public.evidence_documents (org_id, file_id, id);

CREATE TABLE public.evidence_removals (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  evidence_id  uuid NOT NULL UNIQUE REFERENCES public.evidence_documents(evidence_id),
  org_id       uuid NOT NULL REFERENCES public.organisations(id),
  reason       text NOT NULL CHECK (length(trim(reason)) > 0),
  removed_by   text NOT NULL CHECK (length(trim(removed_by)) > 0),
  removed_at   timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION public.forbid_evidence_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '%: append-only (% is not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER evidence_documents_append_only BEFORE UPDATE OR DELETE ON public.evidence_documents FOR EACH ROW EXECUTE FUNCTION public.forbid_evidence_change();
CREATE TRIGGER evidence_removals_append_only BEFORE UPDATE OR DELETE ON public.evidence_removals FOR EACH ROW EXECUTE FUNCTION public.forbid_evidence_change();

ALTER TABLE public.evidence_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_removals ENABLE ROW LEVEL SECURITY;
CREATE POLICY evidence_documents_read ON public.evidence_documents FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY evidence_removals_read ON public.evidence_removals FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.evidence_documents FROM anon;
REVOKE ALL ON public.evidence_removals FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.evidence_documents FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.evidence_removals FROM authenticated;

-- file_test_cleanup(): as in 20261019120000_file_feedback.sql, and the evidence rows of the test organisations (before
-- their files go). The live test deletes its test objects from the bucket through the Storage API first.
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
