-- Rollback of 20261110120000_public_scoring.sql (public scoring, owner 2026-11-08). Run only after the owner's data export,
-- with FILE_PUBLIC_SCORING off and redeployed, so no request writes while the table goes. The table holds only hashed
-- request counts that expire in two days, so nothing is lost that the limits still need.
DROP FUNCTION public.public_score_requests_prune();
DROP TABLE public.public_score_requests;
