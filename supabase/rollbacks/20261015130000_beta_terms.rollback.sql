-- Rollback of 20261015130000_beta_terms.sql.
--
-- WARNING: this removes the record of which beta terms each user accepted, and when. Run it only right after the
-- migration, before any tester has signed in. Once acceptances exist, take a data export first (supabase/README.md)
-- and write a forward migration instead.

BEGIN;

DROP POLICY IF EXISTS beta_terms_read_own ON public.beta_terms_acceptances;
DROP TRIGGER IF EXISTS beta_terms_append_only ON public.beta_terms_acceptances;
DROP TABLE IF EXISTS public.beta_terms_acceptances;
DROP FUNCTION IF EXISTS public.forbid_beta_terms_change();

COMMIT;
