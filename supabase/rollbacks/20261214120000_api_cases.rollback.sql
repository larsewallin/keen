-- Rollback of 20261214120000_api_cases.sql (API v1 cases, owner's draft contract 2026-12-13). Run only after the owner's
-- data export, with KEEN_API_CASES off and redeployed, so no request writes while the table goes. It refuses while any
-- case is recorded, so no case, adjustment or decision is lost silently: export them first and decide.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.api_case_events) THEN
    RAISE EXCEPTION 'api_case_events holds cases: export them and decide before rolling back';
  END IF;
END;
$$;
DROP FUNCTION public.api_case_events_test_cleanup(text);
DROP TRIGGER api_case_events_append_only ON public.api_case_events;
DROP FUNCTION public.forbid_api_case_event_change();
DROP TABLE public.api_case_events;
