// "Listing transfer": is an 8-K Item 3.01 a company moving its listing from one national exchange to another (WMT,
// 2025-11-20: NYSE to Nasdaq), rather than a delisting notice or a failure to meet a listing rule? Owner, 2026-10-22
// (must-fix before the beta): a listing transfer is not a delisting notice, excluded from the Signals panel's Item 3.01
// flag as the Item 2.04 terms-only filings were (statements/defaultWording.js classify204). Never scored.
import { text } from './defaultWording.js';

// the item's heading ("Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of
// Listing") states nothing about the company
const HEADING = /notice of delisting or failure to satisfy (a|the) continued listing rule or standard;?( transfer of listing)?/gi;
const EXCHANGE = '(the )?(nasdaq|new york stock exchange|nyse|cboe|bats|nyse american|nyse mkt|nyse arca)';
// the company moves a listing to another national exchange: "transfer the listing(s) ... to Nasdaq", "transfer its
// listing to the NYSE", or the listing withdrawn from one exchange and approved on another ("the last day of trading on
// NYSE ... approved for listing on Nasdaq"). A security that only begins trading somewhere (a merger, a split-off) is not
// a transfer.
export const TRANSFER = new RegExp(`\\btransfer(ring|red|s)? (of )?(the |its |our |their )?(stock |equity |securities )?(exchange )?listings?\\b(?:[^.]|\\.\\d){0,300}?\\bto ${EXCHANGE}\\b|\\b(withdraw|last day of trading)\\b[^]{0,400}?\\bapproved for listing on ${EXCHANGE}\\b`, 'i');
// a move between Nasdaq's own tiers (Global Select or Global Market to the Capital Market) is how a company cures a
// shortfall: it keeps the flag
export const NASDAQ_TIER = /\bfrom (the )?nasdaq (global|capital)[^.]{0,80}\bto (the )?nasdaq (global|capital)/i;
// anything that is a notice or a shortfall keeps the flag, even next to a transfer: a deficiency letter, a rule not met,
// a determination to delist, a hearing, a suspension, a plan to regain compliance
export const DEFICIENCY = /\bnot in compliance\b|\bnon-?compliance\b|\bno longer (in compliance|complies|compl(y|ies)|meets?|satisf(y|ies))\b|\bdeficien(cy|t)\b|\bfail(ed|ure|s|ing)? to (satisfy|comply|meet|maintain|timely file|file)\b|\bdid not (satisfy|comply|meet)\b|\bminimum (bid|closing|market|stockholders|shareholders)\b|\b(delisting|staff) determination\b|\bhearings? panel\b|\bregain(ed|ing)? compliance\b|\bsuspen(d|ded|sion) (of )?trading\b|\btrading (was|will be|has been) suspended\b|\bdelisting notice\b|\bnotice of (delisting|non-?compliance)\b|\bbelow (the )?(\$1|\$1\.00|minimum)/i;

// a successor's listing under the same ticker (owner, 2026-10-22, decision 3): a holding-company reorganisation, a
// redomiciliation or a successor issuer, its shares trading under the current ticker (XOM, 2026-07-01). The old shares'
// trading is suspended and delisted as part of it, so the suspension is not a shortfall here; every other notice is.
export const SUCCESSOR = /\b(holding company|reorgani[sz]ation|redomicil\w*|successor (issuer|registrant|company)|redomestication)\b/i;
export const SAME_TICKER = /\b(under|with) (the |its )?(same|current|existing|current ticker|unchanged)\b[^.]{0,40}\b(ticker|symbol|trading symbol)\b|\b(ticker|trading) symbol[^.]{0,40}\b(will not change|unchanged|remain the same)\b/i;
const SUSPENSION = /\bsuspen(d|ded|sion) (of )?trading\b|\btrading (was|will be|has been|be) suspended\b|\bthat trading of [^.]{0,80}\bbe suspended\b/gi;
// The Item 3.01 section: from its heading to the next item's heading (or the signatures), so a forward-looking
// statement elsewhere in the 8-K does not decide it
function section(body) {
    const at = body.search(/\bitem\s*3\.01\b/i);
    if (at < 0) return body;
    const rest = body.slice(at + 9);
    const end = rest.search(/\bitem\s*[1-9]\.\d\d\b|\bsignatures?\b/i);
    return body.slice(at, at + 9 + (end < 0 ? rest.length : end));
}

// { read, transferOnly, successor?, sentence }: transferOnly when the item states a move to another exchange and no notice or
// shortfall; successor when a successor lists under the same ticker (decision 3). Text not read, or too short to tell: counted as a delisting notice, as before.
export function classify301(html) {
    const body = text(html).replace(/\s+/g, ' ');
    if (body.trim().length < 200) return { read: false, transferOnly: false, sentence: null };
    const s = section(body).replace(HEADING, ' ');
    const m = s.match(TRANSFER);
    const transferOnly = !!m && !DEFICIENCY.test(s) && !NASDAQ_TIER.test(s);
    const sm = !transferOnly && SUCCESSOR.test(s) ? s.match(SAME_TICKER) : null;
    const successor = !!sm && !DEFICIENCY.test(s.replace(SUSPENSION, ' '));
    const at = m ?? sm;
    return { read: true, transferOnly, ...(successor ? { successor: true } : {}), sentence: at ? s.slice(Math.max(0, at.index - 120), at.index + 180).trim() : null };
}
