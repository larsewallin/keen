// The public pages (owner, 2026-11-08; docs/public-launch-step0-2026-11.md, part 1): the home page a signed-out visitor
// sees when public scoring is on, and the line that stands where a feature needs an account. {product}: PRODUCT_NAME.
export const PUBLIC = {
  homeTitle: '{product}',
  homeLead: 'A transparent score of the short-term credit risk of a US-listed company, from the annual statements of its latest 10-K.',
  homeDetail: 'No account is needed to score a company.',
  tickerLabel: 'Ticker',
  scoreButton: 'Score a company',
  scoring: 'Scoring {ticker} from its latest 10-K…',
  signIn: 'Sign in',
  signUp: 'Sign up',
  // where a feature needs an account, on the home page and on the Upload tab (owner, 2026-11-09): the contact line; the link
  // text opens CONTACT_URL (src/content/product.js) in a new tab
  contactBefore: 'Want your own account, or to upload financial statements? ',
  contactLink: 'Contact me on LinkedIn',
  contactAfter: '.',
  publicNote: 'The Filed score, read-only. Adjustments, payment experience, signatures and saved scores need an account.',
  backHome: 'Score another company',
  notOpen: 'This score is not open in this window. Score the company again from the home page.',
  checking: 'Checking that you are not a robot…'
};
