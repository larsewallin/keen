-- Rollback of 20261029120000_demo_access.sql (demo access, owner 2026-10-28). Run only after the owner's data export.
-- Refuses while a demo organisation that is not a test one exists, or while demo terms acceptances are recorded: retire
-- the demo first (move the demo user out with scripts/file-admin.mjs, export the acceptances), so no row is lost silently.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organisations WHERE is_demo AND NOT is_test) THEN
    RAISE EXCEPTION 'rollback refused: demo organisations exist (their is_demo flag would be lost); retire the demo first';
  END IF;
  IF EXISTS (SELECT 1 FROM public.demo_terms_acceptances) THEN
    RAISE EXCEPTION 'rollback refused: demo terms acceptances are recorded; export them first';
  END IF;
END;
$$;

-- file_test_cleanup(): back to 20261023140000_document_removals.sql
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

DROP FUNCTION public.signin_attempts_prune();
DROP TABLE public.signin_attempts;

DROP TRIGGER demo_terms_append_only ON public.demo_terms_acceptances;
DROP FUNCTION public.forbid_demo_terms_change();
DROP TABLE public.demo_terms_acceptances;

DROP FUNCTION public.demo_new_organisation(uuid, text, boolean);

DROP TRIGGER app_admins_demo_guard ON public.app_admins;
DROP FUNCTION public.demo_admin_guard();
DROP TRIGGER members_demo_guard ON public.members;
DROP FUNCTION public.demo_membership_guard();

-- back to 20261013120000_file_initial.sql
CREATE OR REPLACE FUNCTION public.forbid_is_test_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.is_test IS DISTINCT FROM OLD.is_test THEN
    RAISE EXCEPTION 'organisations: is_test is set at creation only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.organisations DROP COLUMN is_demo;
