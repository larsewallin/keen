// The product name, in one place (owner's decision 2026-10-16: Keen). The pages and Documentation read it;
// internal names stay as they were (repo, Supabase project, FILE_* settings, the noun "file" for a company's record).
export const PRODUCT_NAME = 'Keen';
// The tagline was removed (owner, 2026-11-10: invite-only, minimal, no marketing).
// The positioning line (owner, 2026-10-18): short-term trade-credit risk. Not shown anywhere (nothing imports it).
export const PRODUCT_POSITIONING = 'Short-term trade-credit risk, scored from filed statements.';
// The site: keencredit.co (purchased 2026-10-16); the Vercel address keeps working during the move. Scripts read
// FILE_SITE_URL first, so invites can point at the old address until the domain is confirmed.
export const SITE_URL = 'https://keencredit.co';
export const LEGACY_SITE_URL = 'https://file-credit.vercel.app';
// Where to ask for an account or for uploads (owner, 2026-11-09: no open sign-up for now): the owner's LinkedIn profile,
// opened in a new tab from the contact line (src/components/ui.jsx ContactLine). Empty: the line is not shown.
export const CONTACT_URL = 'https://www.linkedin.com/in/larsewallin/';
