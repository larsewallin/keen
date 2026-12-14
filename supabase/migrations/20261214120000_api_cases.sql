-- API v1 cases and adjustments (owner's draft contract, 2026-12-13; server/keenCases.js, docs/keen-api-2026-11.md). Add-only.
--   api_case_events  one row per event on a case opened through Keen API v1: opened (the company, the filed statements
--                    as sent, who opened it, the original score), proposed (an adjustment with its deltas, reason and
--                    evidence), decided (accept / reject / withdraw, by whom), rescored (the current score). A case is the
--                    replay of its rows in seq order. tenant: a hash of the API key that opened the case (never the key);
--                    a case is read only with the same key.
-- Append-only: no row is changed or deleted (but the live access test's own cases, through api_case_events_test_cleanup) (the filed statements never change; every decision stays on the record).
-- Server only: RLS on, no policy, no grant to anon or authenticated.

CREATE TABLE public.api_case_events (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant    text NOT NULL CHECK (tenant ~ '^[0-9a-f]{64}$'),
  case_id   uuid NOT NULL,
  seq       integer NOT NULL CHECK (seq >= 0 AND seq < 1000),
  kind      text NOT NULL CHECK (kind IN ('opened', 'proposed', 'decided', 'rescored')),
  body      jsonb NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, seq),
  CHECK ((seq = 0) = (kind = 'opened'))
);
CREATE INDEX api_case_events_tenant_idx ON public.api_case_events (tenant, case_id, seq);
ALTER TABLE public.api_case_events ENABLE ROW LEVEL SECURITY;   -- no policy: the server only
REVOKE ALL ON public.api_case_events FROM anon, authenticated;

CREATE FUNCTION public.forbid_api_case_event_change()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND public.in_test_cleanup() THEN RETURN OLD; END IF;   -- api_case_events_test_cleanup() only
  RAISE EXCEPTION 'api_case_events: append-only (% is not allowed)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER api_case_events_append_only BEFORE UPDATE OR DELETE ON public.api_case_events FOR EACH ROW EXECUTE FUNCTION public.forbid_api_case_event_change();

-- The live access test's cases only (scripts/rls-live-test.mjs): cases whose opening row marks the company keen_test,
-- under one tenant. Service role only.
CREATE FUNCTION public.api_case_events_test_cleanup(p_tenant text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('file.test_cleanup', 'on', true);
  WITH gone AS (
    DELETE FROM public.api_case_events e WHERE e.tenant = p_tenant AND e.case_id IN (
      SELECT o.case_id FROM public.api_case_events o WHERE o.tenant = p_tenant AND o.seq = 0 AND o.body->'company'->>'keen_test' = 'true')
    RETURNING 1)
  SELECT count(*)::integer INTO n FROM gone;
  PERFORM set_config('file.test_cleanup', '', true);
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.api_case_events_test_cleanup(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_case_events_test_cleanup(text) TO service_role;
