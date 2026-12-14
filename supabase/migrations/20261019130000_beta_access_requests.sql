-- 20261019130000_beta_access_requests.sql
-- Keen (project "file-credit"), owner's item 5 of 2026-10-19: a "Request beta access" form on the sign-in page (email,
-- company, optional note). Rollback: supabase/rollbacks/20261019130000_beta_access_requests.rollback.sql
--
-- Adds only: one new table and its indexes. No existing table, column or function is changed. Same batch as
-- 20261019120000_file_feedback.sql (one data export for both).
--
--   beta_access_requests  one row per request sent from the signed-out sign-in page: the email, company and optional
--                         note as typed, the time, and source_hash, a keyed hash (HMAC-SHA-256 on the server) of the
--                         sender's network address, kept only to rate-limit the form; the address itself is never
--                         stored. Linked to no account and no organisation.
--
-- Access: nobody but the server. Row-level security is on with no policy, and every privilege is revoked from anon and
-- authenticated, so neither a signed-out visitor nor a signed-in member (admins included) can read or write a row with
-- their own key. The server writes with the service-role key (POST /api/access-request, signed out, honeypot and rate
-- limit in server/accessRequests.js) and reads it for the owner only (GET /api/admin?view=access-requests, app_admins;
-- scripts/file-admin.mjs access-requests). Rows may be deleted by the service role (a request to remove one's email).

CREATE TABLE public.beta_access_requests (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        text NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND position('@' IN email) > 1),
  company      text NOT NULL CHECK (length(company) BETWEEN 1 AND 200),
  note         text CHECK (note IS NULL OR length(note) <= 1000),
  source_hash  text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX beta_access_requests_source_idx ON public.beta_access_requests (source_hash, created_at);
CREATE INDEX beta_access_requests_created_idx ON public.beta_access_requests (created_at);

ALTER TABLE public.beta_access_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.beta_access_requests FROM anon, authenticated;
