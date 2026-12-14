-- 20261015130000_beta_terms.sql
-- File (project "file-credit"), V1 invite-only beta: the beta terms each user accepted at first sign-in
-- (testing only, not a credit rating, confidential). Rollback: supabase/rollbacks/20261015130000_beta_terms.rollback.sql
--
-- Adds only: one table, its trigger and its policy. No existing table or column is changed.
--
--   beta_terms_acceptances   one row per user and terms version: who accepted which version, when. Append-only (a
--                            trigger refuses UPDATE and DELETE, service role included); (user_id, terms_version) is
--                            unique. No foreign key to auth.users, so deleting an account (the live test's test users)
--                            is never blocked; the record of what was accepted stays.
--
-- Access: a signed-in user reads only their own rows; nobody writes with the anon key or a user's token (File's server
-- writes with the service-role key); signed-out visitors see nothing.

CREATE TABLE public.beta_terms_acceptances (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        uuid NOT NULL,
  terms_version  integer NOT NULL CHECK (terms_version > 0),
  accepted_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, terms_version)
);

CREATE FUNCTION public.forbid_beta_terms_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'beta_terms_acceptances: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER beta_terms_append_only BEFORE UPDATE OR DELETE ON public.beta_terms_acceptances FOR EACH ROW EXECUTE FUNCTION public.forbid_beta_terms_change();

ALTER TABLE public.beta_terms_acceptances ENABLE ROW LEVEL SECURITY;
CREATE POLICY beta_terms_read_own ON public.beta_terms_acceptances FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.beta_terms_acceptances FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.beta_terms_acceptances FROM authenticated;
