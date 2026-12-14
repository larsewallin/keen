-- 20261015120000_payment_entries.sql
-- File (project "file-credit"), V1 build step 4: payment experience per company (docs/payment-experience-plan-2026-10.md).
-- Rollback: supabase/rollbacks/20261015120000_payment_entries.rollback.sql
--
-- Adds only: one new table, its trigger, its policy, and file_test_cleanup() extended to remove the new table's rows of
-- test organisations. No existing table or column is changed.
--
--   payment_entries   the user's own payment experience with a company, per organisation and counterparty (the
--                     company's CIK, 10 digits; FMP files without one: 'ticker:<TICKER>'). Append-only versions: an
--                     edit or a removal inserts version n + 1 of the same entry_id; rows are never updated or deleted
--                     (trigger, service role included). (org_id, entry_id, version) is unique, so a concurrent edit is
--                     refused, never merged. `entry` is the version as the file contract writes it.
--
-- Access as for every File table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (File's server writes with the service-role key); signed-out visitors see nothing.

CREATE TABLE public.payment_entries (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.organisations(id),
  counterparty  text NOT NULL CHECK (counterparty ~ '^([0-9]{10}|ticker:.+)$'),
  entry_id      text NOT NULL CHECK (length(entry_id) > 0),
  version       integer NOT NULL CHECK (version > 0),
  entry         jsonb NOT NULL,
  entered_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, entry_id, version)
);
CREATE INDEX payment_entries_counterparty_idx ON public.payment_entries (org_id, counterparty, id);

CREATE FUNCTION public.forbid_payment_entry_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'payment_entries: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER payment_entries_append_only BEFORE UPDATE OR DELETE ON public.payment_entries FOR EACH ROW EXECUTE FUNCTION public.forbid_payment_entry_change();

ALTER TABLE public.payment_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY payment_entries_read ON public.payment_entries FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.payment_entries FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payment_entries FROM authenticated;

-- file_test_cleanup(): as before, and the payment entries of the test organisations (before the organisations go).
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
  DELETE FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.members WHERE org_id = ANY (p_orgs);
  DELETE FROM public.organisations WHERE id = ANY (p_orgs);
  PERFORM set_config('file.test_cleanup', 'off', true);
  RETURN jsonb_build_object('organisations', cardinality(p_orgs), 'files', n_files);
END;
$$;
REVOKE ALL ON FUNCTION public.file_test_cleanup(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_test_cleanup(uuid[]) TO service_role;
