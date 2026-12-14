-- 20261013120000_file_initial.sql
-- File (project "file-credit"), build order step 5, first slice. Rollback: supabase/rollbacks/20261013120000_file_initial.rollback.sql
--
-- Model
--   organisations     an account (organisations from the start; one member at first)
--   members           who belongs to an organisation and with which role ('user': decides and signs)
--   app_admins        who may open the internal Test results page
--   files             one row per file: the file contract's record (jsonb), owned by an organisation
--   file_versions     append-only history: every save of a file record, so no signed score, request or evidence is
--                     ever lost by an update (rows are only inserted, never updated or deleted)
--   file_shares       requesters (customer / customer's agent) on one file; not members, never decide or sign
--   audit_log         append-only: who did what, on which file, when
--   sec_cache         statements fetched from SEC, shared by all users (server only)
--   sec_rate          the shared SEC limiter: a token bucket held by take_sec_token() (server only)
--
-- Access
--   Every table has row-level security. Signed-in users (role `authenticated`) may only READ, and only rows of their own
--   organisation (files, versions, shares, audit) or their own membership / admin row. Nobody may insert, update or
--   delete through the API with the anon key or a user's token: every write goes through File's server functions,
--   which use the service-role key and run the file contract's rules. The `anon` role (signed out) has no access at all.
--   Requesters are not members: they cannot read files directly; the server returns them a filtered view.
--   Files are never hard-deleted by the app (deleted_at marks a deletion; the record and its versions stay).
--
-- Append-only, enforced in the database (triggers; they apply to the service role too):
--   file_versions, audit_log   no UPDATE, no DELETE
--   files                      no DELETE (a deletion is deleted_at); updates are allowed (the server's versioned saves)
--   The only exception: file_test_cleanup(), callable with the service-role key only, may delete the rows of
--   organisations marked is_test (the live test script's own organisations), and refuses any other organisation.

-- ---------- tables ----------

CREATE TABLE public.organisations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(trim(name)) > 0),
  is_test     boolean NOT NULL DEFAULT false,   -- test organisations, created and deleted by the test scripts
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.members (
  org_id      uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('user')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX members_user_idx ON public.members (user_id);

CREATE TABLE public.app_admins (
  user_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.files (
  file_id     text PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES public.organisations(id),
  ticker      text NOT NULL,
  period_end  text,
  record      jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  created_by  uuid REFERENCES auth.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX files_org_ticker_idx ON public.files (org_id, ticker);

CREATE TABLE public.file_versions (
  id          bigserial PRIMARY KEY,
  file_id     text NOT NULL REFERENCES public.files(file_id),
  version     integer NOT NULL,
  record      jsonb NOT NULL,
  action      text NOT NULL,
  saved_by    uuid REFERENCES auth.users(id),
  saved_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, version)
);

CREATE TABLE public.file_shares (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id     text NOT NULL REFERENCES public.files(file_id),
  user_id     uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  email       text NOT NULL,
  role        text NOT NULL CHECK (role IN ('customer', 'customer-agent')),
  invited_by  uuid REFERENCES auth.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '90 days',
  revoked_at  timestamptz
);
CREATE INDEX file_shares_user_idx ON public.file_shares (user_id);

CREATE TABLE public.audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     uuid,
  org_id      uuid,
  file_id     text,
  action      text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb   -- never evidence text or documents; ids and outcomes only
);
CREATE INDEX audit_log_org_idx ON public.audit_log (org_id, at);

CREATE TABLE public.sec_cache (
  key         text PRIMARY KEY,          -- 'statements:<TICKER>'
  value       jsonb NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.sec_rate (
  id          integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  tokens      double precision NOT NULL,
  refilled_at timestamptz NOT NULL
);
INSERT INTO public.sec_rate (id, tokens, refilled_at) VALUES (1, 4, now());

-- ---------- helpers ----------

-- Is the signed-in user a member of this organisation? SECURITY DEFINER so the policies below can read members
-- without recursing into members' own policy.
CREATE FUNCTION public.is_org_member(p_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.members WHERE org_id = p_org AND user_id = auth.uid()); $$;
REVOKE ALL ON FUNCTION public.is_org_member(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated;

-- The shared SEC limiter: one token per SEC request, refilled at p_rate per second up to p_burst. Returns the number
-- of seconds the caller must wait before sending (0 = now). Tokens may go negative: the wait is a reservation, so all
-- callers together stay within p_rate per second. Server only (service role).
CREATE FUNCTION public.take_sec_token(p_rate double precision DEFAULT 4, p_burst double precision DEFAULT 4)
RETURNS double precision
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r public.sec_rate%ROWTYPE;
  t double precision;
BEGIN
  SELECT * INTO r FROM public.sec_rate WHERE id = 1 FOR UPDATE;
  t := least(p_burst, r.tokens + extract(epoch FROM (clock_timestamp() - r.refilled_at)) * p_rate) - 1;
  UPDATE public.sec_rate SET tokens = t, refilled_at = clock_timestamp() WHERE id = 1;
  IF t >= 0 THEN RETURN 0; END IF;
  RETURN -t / p_rate;
END;
$$;
REVOKE ALL ON FUNCTION public.take_sec_token(double precision, double precision) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_sec_token(double precision, double precision) TO service_role;

-- ---------- append-only, in the database ----------

-- Set only inside file_test_cleanup() (transaction-local); no API path can set it: set_config is not exposed.
CREATE FUNCTION public.in_test_cleanup()
RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(current_setting('file.test_cleanup', true), '') = 'on'; $$;

CREATE FUNCTION public.forbid_files_delete()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF public.in_test_cleanup() AND EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'files: rows are never deleted (set deleted_at instead)' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE FUNCTION public.forbid_version_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND EXISTS (
    SELECT 1 FROM public.files f JOIN public.organisations o ON o.id = f.org_id WHERE f.file_id = OLD.file_id AND o.is_test) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'file_versions: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE FUNCTION public.forbid_audit_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() AND (
    EXISTS (SELECT 1 FROM public.organisations o WHERE o.id = OLD.org_id AND o.is_test)
    OR EXISTS (SELECT 1 FROM public.files f JOIN public.organisations o ON o.id = f.org_id WHERE f.file_id = OLD.file_id AND o.is_test)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_log: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER files_no_delete BEFORE DELETE ON public.files FOR EACH ROW EXECUTE FUNCTION public.forbid_files_delete();
CREATE TRIGGER file_versions_append_only BEFORE UPDATE OR DELETE ON public.file_versions FOR EACH ROW EXECUTE FUNCTION public.forbid_version_change();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.forbid_audit_change();

-- is_test is set only when an organisation is created: no UPDATE may change it (either way), service role included,
-- so a real organisation can never be turned into a test one and removed by file_test_cleanup().
CREATE FUNCTION public.forbid_is_test_change()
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
CREATE TRIGGER organisations_is_test_fixed BEFORE UPDATE ON public.organisations FOR EACH ROW EXECUTE FUNCTION public.forbid_is_test_change();

-- Removes everything belonging to the given TEST organisations (is_test) and refuses if any of them is not a test
-- organisation. Used only by scripts/rls-live-test.mjs. Service role only.
CREATE FUNCTION public.file_test_cleanup(p_orgs uuid[])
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
  DELETE FROM public.files WHERE org_id = ANY (p_orgs);
  DELETE FROM public.members WHERE org_id = ANY (p_orgs);
  DELETE FROM public.organisations WHERE id = ANY (p_orgs);
  PERFORM set_config('file.test_cleanup', 'off', true);
  RETURN jsonb_build_object('organisations', cardinality(p_orgs), 'files', n_files);
END;
$$;
REVOKE ALL ON FUNCTION public.file_test_cleanup(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_test_cleanup(uuid[]) TO service_role;

-- ---------- row-level security ----------

ALTER TABLE public.organisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_admins    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_shares   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sec_cache     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sec_rate      ENABLE ROW LEVEL SECURITY;

-- Read-only policies for signed-in users; no write policies for anyone (writes: service role only).
CREATE POLICY organisations_read ON public.organisations FOR SELECT TO authenticated USING (public.is_org_member(id));
CREATE POLICY members_read ON public.members FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_org_member(org_id));
CREATE POLICY app_admins_read ON public.app_admins FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY files_read ON public.files FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY file_versions_read ON public.file_versions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.files f WHERE f.file_id = file_versions.file_id AND public.is_org_member(f.org_id)));
CREATE POLICY file_shares_read ON public.file_shares FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.files f WHERE f.file_id = file_shares.file_id AND public.is_org_member(f.org_id)));
CREATE POLICY audit_log_read ON public.audit_log FOR SELECT TO authenticated USING (org_id IS NOT NULL AND public.is_org_member(org_id));
-- sec_cache, sec_rate: no policies (server only).

-- Table privileges as a second line: signed-out visitors get nothing; signed-in users may only SELECT.
REVOKE ALL ON public.organisations, public.members, public.app_admins, public.files, public.file_versions,
  public.file_shares, public.audit_log, public.sec_cache, public.sec_rate FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.organisations, public.members, public.app_admins, public.files,
  public.file_versions, public.file_shares, public.audit_log, public.sec_cache, public.sec_rate FROM authenticated;
REVOKE ALL ON public.sec_cache, public.sec_rate FROM authenticated;
