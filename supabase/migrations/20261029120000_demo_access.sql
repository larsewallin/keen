-- Demo access (owner, 2026-10-28; docs/demo-access-step0-2026-10.md): one shared demo account, entered by typing the
-- demo address on the sign-in page. Add-only: nothing existing is dropped or rewritten, and no append-only rule gains
-- an exception (the reset never deletes).
--   organisations.is_demo        new, false by default, set at creation only (like is_test)
--   demo_new_organisation()       the reset: a fresh demo organisation and the demo user's membership moved to it, in one
--                                 transaction; the old organisation's rows stay, unreachable (no member)
--   guards                        a demo organisation has one member; a demo member is never an admin and never joins an
--                                 organisation that is not a demo one
--   demo_terms_acceptances        the beta terms accepted on each demo visit (session), append-only
--   signin_attempts               the per-attempt rate limit of /api/signin (a keyed hash of the sender, never its address)
--   file_test_cleanup()           also removes the terms acceptances of the test organisations' members
-- Rollback: supabase/rollbacks/20261029120000_demo_access.rollback.sql

-- ---------- organisations.is_demo ----------

ALTER TABLE public.organisations ADD COLUMN is_demo boolean NOT NULL DEFAULT false;

-- is_test and is_demo are set only when an organisation is created: no UPDATE may change either (service role included)
CREATE OR REPLACE FUNCTION public.forbid_is_test_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.is_test IS DISTINCT FROM OLD.is_test THEN
    RAISE EXCEPTION 'organisations: is_test is set at creation only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.is_demo IS DISTINCT FROM OLD.is_demo THEN
    RAISE EXCEPTION 'organisations: is_demo is set at creation only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------- guards ----------

-- members: a demo organisation has exactly one member, never an admin; a member of a demo organisation joins no
-- organisation that is not a demo one, and a member of a normal organisation never joins a demo one
CREATE FUNCTION public.demo_membership_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  joining_demo boolean;
BEGIN
  SELECT o.is_demo INTO joining_demo FROM public.organisations o WHERE o.id = NEW.org_id;
  IF joining_demo THEN
    IF EXISTS (SELECT 1 FROM public.members m WHERE m.org_id = NEW.org_id AND m.user_id <> NEW.user_id) THEN
      RAISE EXCEPTION 'members: a demo organisation has one member' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'members: an admin is never a demo member' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF EXISTS (SELECT 1 FROM public.members m JOIN public.organisations o ON o.id = m.org_id WHERE m.user_id = NEW.user_id AND NOT o.is_demo) THEN
      RAISE EXCEPTION 'members: a member of another organisation is never a demo member' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.members m JOIN public.organisations o ON o.id = m.org_id WHERE m.user_id = NEW.user_id AND o.is_demo) THEN
    RAISE EXCEPTION 'members: a demo member joins no other organisation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER members_demo_guard BEFORE INSERT OR UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION public.demo_membership_guard();

-- app_admins: a member of a demo organisation is never an admin
CREATE FUNCTION public.demo_admin_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.members m JOIN public.organisations o ON o.id = m.org_id WHERE m.user_id = NEW.user_id AND o.is_demo) THEN
    RAISE EXCEPTION 'app_admins: a demo member is never an admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_admins_demo_guard BEFORE INSERT OR UPDATE ON public.app_admins FOR EACH ROW EXECUTE FUNCTION public.demo_admin_guard();

-- ---------- the reset: a fresh demo organisation ----------

-- Creates a demo organisation and moves the demo user's membership to it, in one transaction. The user's earlier demo
-- organisations keep every row (files, versions, payment entries, feedback, audit) and lose their member, so nothing
-- of them is reachable: RLS and the server read an organisation's rows for its members only. Nothing is deleted but the
-- membership rows. Refuses an admin and a member of any organisation that is not a demo one. p_test: the live test's
-- own demo organisations (is_test as well, removed by file_test_cleanup()). Service role only.
CREATE FUNCTION public.demo_new_organisation(p_user uuid, p_name text, p_test boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  new_org uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user) THEN
    RAISE EXCEPTION 'demo_new_organisation: no such user';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = p_user) THEN
    RAISE EXCEPTION 'demo_new_organisation: the demo user is never an admin';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members m JOIN public.organisations o ON o.id = m.org_id WHERE m.user_id = p_user AND NOT o.is_demo) THEN
    RAISE EXCEPTION 'demo_new_organisation: the user belongs to an organisation that is not a demo one';
  END IF;
  INSERT INTO public.organisations (name, is_demo, is_test) VALUES (p_name, true, p_test) RETURNING id INTO new_org;
  DELETE FROM public.members m USING public.organisations o WHERE m.org_id = o.id AND o.is_demo AND m.user_id = p_user;
  INSERT INTO public.members (org_id, user_id, role) VALUES (new_org, p_user, 'user');
  INSERT INTO public.audit_log (user_id, org_id, action, detail) VALUES (p_user, new_org, 'demo reset', jsonb_build_object('organisation', new_org));
  RETURN new_org;
END;
$$;
REVOKE ALL ON FUNCTION public.demo_new_organisation(uuid, text, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.demo_new_organisation(uuid, text, boolean) TO service_role;

-- ---------- the beta terms, accepted on each demo visit ----------

CREATE TABLE public.demo_terms_acceptances (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        uuid NOT NULL,                     -- the demo user (no foreign key: the rows outlive a user, as beta_terms_acceptances)
  session_id     uuid NOT NULL,                     -- the demo session (the access token's session id)
  terms_version  integer NOT NULL CHECK (terms_version > 0),
  source_hash    text,                              -- a keyed hash of the sender's network address, never the address
  accepted_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, terms_version)
);
CREATE INDEX demo_terms_acceptances_user_idx ON public.demo_terms_acceptances (user_id, accepted_at);

-- append-only; deleted only by file_test_cleanup() for the members of test organisations
CREATE FUNCTION public.forbid_demo_terms_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (
    SELECT 1 FROM public.members m JOIN public.organisations o ON o.id = m.org_id WHERE m.user_id = OLD.user_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'demo_terms_acceptances: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER demo_terms_append_only BEFORE UPDATE OR DELETE ON public.demo_terms_acceptances FOR EACH ROW EXECUTE FUNCTION public.forbid_demo_terms_change();
ALTER TABLE public.demo_terms_acceptances ENABLE ROW LEVEL SECURITY;   -- no policy: no user reads them; the server only

-- ---------- the sign-in rate limit ----------

CREATE TABLE public.signin_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_hash  text NOT NULL,                       -- a keyed hash of the sender's network address, never the address
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX signin_attempts_source_idx ON public.signin_attempts (source_hash, at);
CREATE INDEX signin_attempts_at_idx ON public.signin_attempts (at);
ALTER TABLE public.signin_attempts ENABLE ROW LEVEL SECURITY;          -- no policy: the server only

-- attempts older than two days carry no information for the limit: removed by the server, service role only
CREATE FUNCTION public.signin_attempts_prune()
RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH gone AS (DELETE FROM public.signin_attempts WHERE at < now() - interval '2 days' RETURNING 1) SELECT count(*)::integer FROM gone;
$$;
REVOKE ALL ON FUNCTION public.signin_attempts_prune() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.signin_attempts_prune() TO service_role;

-- ---------- file_test_cleanup(): as in 20261023140000_document_removals.sql, and the members' demo terms acceptances ----------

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
  DELETE FROM public.demo_terms_acceptances WHERE user_id IN (SELECT m.user_id FROM public.members m WHERE m.org_id = ANY (p_orgs));
  DELETE FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.members WHERE org_id = ANY (p_orgs);
  DELETE FROM public.organisations WHERE id = ANY (p_orgs);
  PERFORM set_config('file.test_cleanup', 'off', true);
  RETURN jsonb_build_object('organisations', cardinality(p_orgs), 'files', n_files);
END;
$$;
REVOKE ALL ON FUNCTION public.file_test_cleanup(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_test_cleanup(uuid[]) TO service_role;
