// Amounts rebuilt from the printed strings the reader cites (never the model's arithmetic): "(1,234.5)" in millions with
// sign +1 -> -1,234,500,000. Pure.
export const SCALE = Object.freeze({ dollars: 1, thousands: 1e3, millions: 1e6, billions: 1e9 });
export const norm = (s) => String(s ?? '').replace(/[$,\s]/g, '').replace(/[—–]/g, '-');
// a printed amount -> a number in its printed units; a dash alone is 0; NaN when it is not an amount
export function printedNumber(printed) {
    const s = norm(printed);
    if (s === '-' || s === '') return 0;
    if (!/^\(?-?\(?\d+(?:\.\d+)?\)?$/.test(s)) return NaN;
    const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
    const v = Number(s.replace(/[()-]/g, ''));
    return neg ? -v : v;
}
// a line's value in dollars from its cited parts, with Keen's sign convention for the template (statements/upload-template.js:
// a cost, an outflow or a liability entered positive; 'any' lines keep their sign)
export function lineDollars(parts, sign = 'positive') {
    let v = 0;
    for (const p of parts) {
        const n = printedNumber(p.printed);
        if (!Number.isFinite(n) || !SCALE[p.units]) return NaN;
        v += (p.sign === -1 ? -1 : 1) * n * SCALE[p.units];
    }
    return sign === 'any' ? v : Math.abs(v);
}
// half a printed unit, summed over the parts (the gold set's tolerance)
export const slackOf = (parts) => parts.reduce((a, p) => a + 0.51 * SCALE[p.units] / 10 ** ((String(p.printed).match(/\.(\d+)/) || ['', ''])[1].length), 0);
