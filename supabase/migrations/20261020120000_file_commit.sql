-- 20261020120000_file_commit.sql
-- Keen (project "file-credit"), Workstream 4 step 1 (docs/ws4-governance-step0-2026-10.md, point 0.3): each save of a
-- file was three separate writes (the files row, its file_versions row, its audit_log rows), so a failure between them
-- could leave a save without its history or its audit entry. This function does them in one transaction, together
-- with the payment entry versions of the same save. Rollback: supabase/rollbacks/20261020120000_file_commit.rollback.sql
--
-- Adds only: one function. No table, column, trigger or policy is changed; the append-only triggers on file_versions,
-- audit_log and payment_entries and the no-delete trigger on files apply inside it as before.
--
--   file_commit(p_org, p_user, p_action, p_changes, p_payments, p_audits)
--     p_changes   [{ kind: 'insert' | 'update' | 'delete', file_id, record?, version? }]: an insert creates the file
--                 (version 1); an update or a soft delete applies only when the stored version is `version` (else
--                 nothing is written: "changed meanwhile"); each writes its file_versions row (action p_action, or
--                 'delete' for a deletion), saved_by p_user.
--     p_payments  [{ key, versions: [entry] }]: payment entry versions, inserted (entered_by p_user).
--     p_audits    [{ file_id, action, detail }]: audit rows (user p_user, organisation p_org).
--   Everything or nothing: any refusal (a stale version, a file or payment version that already exists, a trigger)
--   rolls back the whole save. Refusals the server reports as 409 carry SQLSTATE FC409.
--
-- Access: service role only (File's server). EXECUTE is revoked from public, anon and authenticated. SECURITY INVOKER:
-- it runs with the caller's rights, so it can do nothing the service role could not already do table by table.

CREATE FUNCTION public.file_commit(p_org uuid, p_user uuid, p_action text, p_changes jsonb, p_payments jsonb, p_audits jsonb)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  c jsonb;
  p jsonb;
  v jsonb;
  a jsonb;
  kind text;
  fid text;
  expected integer;
  saved jsonb;
  n_files integer := 0;
  n_payments integer := 0;
  n_audits integer := 0;
BEGIN
  IF p_org IS NULL OR p_action IS NULL OR length(trim(p_action)) = 0 THEN
    RAISE EXCEPTION 'file_commit: an organisation and an action are required';
  END IF;

  FOR c IN SELECT value FROM jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) LOOP
    kind := c->>'kind';
    fid := c->>'file_id';
    IF fid IS NULL OR length(fid) = 0 THEN RAISE EXCEPTION 'file_commit: a change without a file_id'; END IF;
    IF kind = 'insert' THEN
      IF EXISTS (SELECT 1 FROM public.files WHERE file_id = fid) THEN
        RAISE EXCEPTION 'The file % already exists', fid USING ERRCODE = 'FC409';
      END IF;
      INSERT INTO public.files (file_id, org_id, ticker, period_end, record, version, created_by)
        VALUES (fid, p_org, c->'record'->>'ticker', c->'record'->'display'->>'periodEnd', c->'record', 1, p_user);
      INSERT INTO public.file_versions (file_id, version, record, action, saved_by) VALUES (fid, 1, c->'record', p_action, p_user);
    ELSIF kind IN ('update', 'delete') THEN
      expected := (c->>'version')::integer;
      IF kind = 'delete' THEN
        UPDATE public.files SET version = version + 1, deleted_at = now(), updated_at = now()
          WHERE file_id = fid AND org_id = p_org AND version = expected AND deleted_at IS NULL
          RETURNING record INTO saved;
      ELSE
        UPDATE public.files SET version = version + 1, record = c->'record', updated_at = now()
          WHERE file_id = fid AND org_id = p_org AND version = expected AND deleted_at IS NULL
          RETURNING record INTO saved;
      END IF;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'The file % changed meanwhile; reload and try again', fid USING ERRCODE = 'FC409';
      END IF;
      INSERT INTO public.file_versions (file_id, version, record, action, saved_by)
        VALUES (fid, expected + 1, saved, CASE WHEN kind = 'delete' THEN 'delete' ELSE p_action END, p_user);
    ELSE
      RAISE EXCEPTION 'file_commit: unknown change kind %', coalesce(kind, 'null');
    END IF;
    n_files := n_files + 1;
  END LOOP;

  FOR p IN SELECT value FROM jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) LOOP
    FOR v IN SELECT value FROM jsonb_array_elements(coalesce(p->'versions', '[]'::jsonb)) LOOP
      IF EXISTS (SELECT 1 FROM public.payment_entries WHERE org_id = p_org AND entry_id = v->>'entry_id' AND version = (v->>'version')::integer) THEN
        RAISE EXCEPTION 'Payment entry % version % already exists; reload and try again', v->>'entry_id', v->>'version' USING ERRCODE = 'FC409';
      END IF;
      INSERT INTO public.payment_entries (org_id, counterparty, entry_id, version, entry, entered_by)
        VALUES (p_org, p->>'key', v->>'entry_id', (v->>'version')::integer, v, p_user);
      n_payments := n_payments + 1;
    END LOOP;
  END LOOP;

  FOR a IN SELECT value FROM jsonb_array_elements(coalesce(p_audits, '[]'::jsonb)) LOOP
    INSERT INTO public.audit_log (user_id, org_id, file_id, action, detail)
      VALUES (p_user, p_org, a->>'file_id', a->>'action', coalesce(a->'detail', '{}'::jsonb));
    n_audits := n_audits + 1;
  END LOOP;

  RETURN jsonb_build_object('files', n_files, 'payments', n_payments, 'audits', n_audits);
END;
$$;
REVOKE ALL ON FUNCTION public.file_commit(uuid, uuid, text, jsonb, jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.file_commit(uuid, uuid, text, jsonb, jsonb, jsonb) TO service_role;
