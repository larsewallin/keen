-- 20261023120000_ai_calls.sql
-- Keen (project "file-credit"), AI usage (owner, 2026-10-22; server/ai.js). Rollback:
-- supabase/rollbacks/20261023120000_ai_calls.rollback.sql
--
-- Adds only: one new table with its trigger and policy, one function for the server's usage check, and
-- file_test_cleanup() extended. No existing table or column is changed.
--
--   ai_calls   one row per call to Anthropic's API (the any-format reader and the Review notes), written by the server
--              after the call: the organisation, the user, the purpose, the model, the tokens, the cost in US dollars,
--              the document read (an upload id, for the monthly cap), whether the call counts as reading a document,
--              the outcome and the time taken. Never the prompt, the document or the answer. Append-only (trigger,
--              service role included).
--   ai_usage_since(org, since)   the calls, documents and cost of one organisation since a time (the monthly cap);
--              the service role only.
--
-- Access as for every Keen table: signed-in members may only READ their own organisation's rows; nobody writes with
-- the anon key or a user's token (the server writes with the service-role key); signed-out visitors see nothing.

CREATE TABLE public.ai_calls (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           uuid NOT NULL REFERENCES public.organisations(id),
  user_id          uuid,
  purpose          text NOT NULL CHECK (purpose IN ('review-notes', 'document-read')),
  model            text NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
  input_tokens     integer CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens    integer CHECK (output_tokens IS NULL OR output_tokens >= 0),
  cost_usd         numeric(12, 6) CHECK (cost_usd IS NULL OR cost_usd >= 0),
  document_id      uuid,
  counts_document  boolean NOT NULL DEFAULT false,
  outcome          text NOT NULL CHECK (length(outcome) BETWEEN 1 AND 40),
  error            text CHECK (error IS NULL OR length(error) <= 200),
  ms               integer CHECK (ms IS NULL OR ms >= 0),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_calls_org_time_idx ON public.ai_calls (org_id, created_at);

CREATE TRIGGER ai_calls_append_only BEFORE UPDATE OR DELETE ON public.ai_calls FOR EACH ROW EXECUTE FUNCTION public.forbid_evidence_change();

ALTER TABLE public.ai_calls ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_calls_read ON public.ai_calls FOR SELECT TO authenticated USING (public.is_org_member(org_id));
REVOKE ALL ON public.ai_calls FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ai_calls FROM authenticated;

CREATE FUNCTION public.ai_usage_since(p_org uuid, p_since timestamptz)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'calls', count(*),
    'documents', count(*) FILTER (WHERE counts_document),
    'cost_usd', coalesce(sum(cost_usd), 0))
  FROM public.ai_calls WHERE org_id = p_org AND created_at >= p_since;
$$;
REVOKE ALL ON FUNCTION public.ai_usage_since(uuid, timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_usage_since(uuid, timestamptz) TO service_role;

-- file_test_cleanup(): as in 20261022130000_statement_uploads.sql, and the AI calls of the test organisations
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
