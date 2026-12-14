// Executive change (8-K Item 5.02) for the Signals panel (2026-10-15; docs/signals-step0-2026-10.md): does the item's
// text state a departure, and of the CEO or CFO? The same reader runs on the look-back (scripts/lookback/exec502.mjs)
// and in the SEC client (the 5.02 8-Ks in the 12-month window). Never scored.
const CEO = /chief executive officer|principal executive officer|\bCEO\b/i;
const CFO = /chief financial officer|principal financial officer|principal accounting officer|\bCFO\b/i;
// departures stated as fact (past or announced), not compensation terms ("upon termination without cause")
const DEPART = /\b(resigned|resignation (of|as|from|from his|from her|effective)|tendered (his|her|their) resignation|will resign|intends? to resign|retired|will retire|retirement (of|from|as|effective)|intends? to retire|stepped down|will step down|to step down|departed|departure of|was terminated|terminated the employment|terminated (his|her) employment|employment .{0,40}was terminated|passed away|will not stand for re-?election|not to stand for re-?election|decided not to seek re-?election|ceased to (serve|be))\b/i;
const APPOINT = /\b(appointed|appoint|elected|named|hired|promoted|will (join|serve|become))\b/i;
export function item502Text(html) {
    const t = String(html || '').replace(/<[^>]+>/g, ' ').replace(/&#160;|&nbsp;|&#xa0;/gi, ' ').replace(/&#8217;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ').replace(/\s+/g, ' ');
    const i = t.search(/Item\s*5\.02/i);
    if (i < 0) return null;
    // the item's standard heading ("Departure of Directors or Certain Officers; Election of Directors; Appointment of Certain
    // Officers; Compensatory Arrangements of Certain Officers") is not a departure: removed wherever it appears
    const rest = t.slice(i + 9).replace(/Departure of Directors or (Certain|Principal) Officers(;[^.]{0,200}?Officers)?\s*\.?/gi, ' ');
    const j = rest.search(/Item\s*\d\.\d\d/i);
    return rest.slice(0, j > 0 ? Math.min(j, 8000) : 8000);
}
export function classify502(text) {
    if (!text) return { read: false };
    const sentences = text.split(/(?<=[.;])\s+/);
    const dep = sentences.filter((s) => DEPART.test(s));
    return { read: true, departure: dep.length > 0, ceoDeparture: dep.some((s) => CEO.test(s)), cfoDeparture: dep.some((s) => CFO.test(s)),
        appointment: sentences.some((s) => APPOINT.test(s)), example: dep[0]?.slice(0, 220) || null };
}

