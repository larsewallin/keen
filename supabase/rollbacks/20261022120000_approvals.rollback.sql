-- Rollback of 20261022120000_approvals.sql.
--
-- Run it only while no member is an approver: it refuses (and changes nothing) if any members row has role
-- 'approver' or can_approve true. Remove those rows' approval rights with the owner's script first, and take a data
-- export (supabase/README.md). Approvals already recorded stay on the files' records and in file_versions and
-- audit_log; the app treats them as history once approval rights are gone.
--
-- Revert the app first (the server reads members.can_approve).

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.members WHERE role = 'approver' OR can_approve) THEN
    RAISE EXCEPTION 'approvals rollback: members with approval rights exist; remove them first (nothing was changed)';
  END IF;
END;
$$;

ALTER TABLE public.members DROP CONSTRAINT members_approver_can_approve;
ALTER TABLE public.members DROP COLUMN can_approve;
ALTER TABLE public.members DROP CONSTRAINT members_role_check;
ALTER TABLE public.members ADD CONSTRAINT members_role_check CHECK (role IN ('user'));

COMMIT;
