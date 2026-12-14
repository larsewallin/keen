-- 20261019120000_file_feedback.sql
-- Keen (project "file-credit"), beta readiness (owner, 2026-10-19): a feedback button on every file ("Score looks wrong"
-- / "Something is unclear", free text). Rollback: supabase/rollbacks/20261019120000_file_feedback.rollback.sql
--
-- Adds only: one new table, its trigger, its policy, and file_test_cleanup() extended to remove the new table's rows of
-- test organisations. No existing table or column is changed.
--
--   file_feedback   one row per message: the organisation, the file, its ticker and scoring revision, the kind, the
--                   text and the time. No user id and no email (owner: organisation-scoped, no email in the record).
--                   Append-only (a trigger refuses UPDATE and DELETE, service role included, except the live test's
--                   cleanup of test organisations).
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing. The
-- owner's internal list reads with the service role (scripts/file-admin.mjs feedback).

CREATE TABLE public.file_feedback (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id            uuid NOT NULL REFERENCES public.organisations(id),
  file_id           text NOT NULL REFERENCES public.files(file_id),
  ticker            text NOT NULL,
  scoring_revision  integer,
  kind              text NOT NULL CHECK (kind IN ('score_wrong', 'unclear')),
  message           text NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX file_feedback_org_idx ON public.file_feedback (org_id, created_at);

CREATE FUNCTION public.forbid_file_feedback_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'file_feedback: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER file_feedback_append_only BEFORE UPDATE OR DELETE ON public.file_feedback FOR EACH ROW EXECUTE FUNCTION public.forbid_file_feedback_change();

ALTER TABLE public.file_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY file_feedback_read ON public.file_feedback FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.file_feedback FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.file_feedback FROM authenticated;

-- file_test_cleanup(): as in 20261015120000_payment_entries.sql, and the feedback of the test organisations (before
-- their files go).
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
