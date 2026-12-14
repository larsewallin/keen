-- Public scoring (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 2). Add-only.
--   public_score_requests  one row per signed-out score request (GET /api/public-score): a keyed hash of the sender's
--                          address (never the address), whether the request needed SEC, and when. Counted for the
--                          per-visitor and global limits (server/publicScore.js); rows older than two days are pruned.
-- Server only: RLS on, no policy, no grant to anon or authenticated. The score cache (part 3) is after launch (owner,
-- 2026-11-08) and comes in a migration of its own.

CREATE TABLE public.public_score_requests (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_hash  text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  sec_read     boolean NOT NULL,            -- the request needed SEC (the statements were not fresh in sec_cache)
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX public_score_requests_source_idx ON public.public_score_requests (source_hash, at);
CREATE INDEX public_score_requests_at_idx ON public.public_score_requests (at, sec_read);
ALTER TABLE public.public_score_requests ENABLE ROW LEVEL SECURITY;   -- no policy: the server only
REVOKE ALL ON public.public_score_requests FROM anon, authenticated;

-- requests older than two days carry no information for the limits (the longest window is a day)
CREATE FUNCTION public.public_score_requests_prune()
RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH gone AS (DELETE FROM public.public_score_requests WHERE at < now() - interval '2 days' RETURNING 1) SELECT count(*)::integer FROM gone;
$$;
REVOKE ALL ON FUNCTION public.public_score_requests_prune() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_score_requests_prune() TO service_role;
