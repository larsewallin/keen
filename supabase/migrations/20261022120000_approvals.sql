-- 20261022120000_approvals.sql
-- Keen (project "file-credit"), Workstream 4 step 5: second-person approval of Signed scores
-- (docs/ws4-governance-step0-2026-10.md section 4, decided 2026-10-20; docs/ws4-approval-step5-2026-10.md).
-- Rollback: supabase/rollbacks/20261022120000_approvals.rollback.sql
--
-- Adds only: who may approve. No table is created and no existing column is changed or dropped.
--
--   members.role         'user' (enters, decides, signs), now also 'approver' (an approver-only seat: reads the
--                        organisation's files and approves, changes nothing else). The CHECK constraint is replaced to
--                        allow the new value; every existing row ('user') still satisfies it.
--   members.can_approve  new, false by default: a 'user' who may also approve. An 'approver' row must have it true.
--
-- The approvals themselves are kept on the file's record (append-only through file_versions) and saved with their
-- audit row in one file_commit() (20261020120000_file_commit.sql), as every other entry on a file. Members can only
-- read their own membership as before; nobody writes members with the anon key or a user's token (the owner's script
-- sets roles with the service role).

ALTER TABLE public.members DROP CONSTRAINT members_role_check;
ALTER TABLE public.members ADD CONSTRAINT members_role_check CHECK (role IN ('user', 'approver'));
ALTER TABLE public.members ADD COLUMN can_approve boolean NOT NULL DEFAULT false;
ALTER TABLE public.members ADD CONSTRAINT members_approver_can_approve CHECK (role <> 'approver' OR can_approve);
