// Company names for display (ui-final-touches item 1, decided 2026-10-16): SEC filer names come in capitals
// ("McDONALD'S CORPORATION"). A name with no lower-case word is title-cased; a name already in mixed case ("Apple Inc.")
// is shown as filed. Short all-capital words (3 letters or fewer, e.g. NRG, CVS, IBM) and words with a digit or "&"
// (AT&T, 3M) are read as acronyms and kept; a few connecting words go lower case; "Mc" names keep their capital.
const SMALL = new Set(['OF', 'AND', 'THE', 'FOR', 'IN', 'ON', 'AT', 'TO', 'DE', 'DU']);
const WORDS = new Map([['INC', 'Inc'], ['CO', 'Co'], ['LTD', 'Ltd'], ['CORP', 'Corp']]);
const ACRONYM = new Set(['LLC', 'LP', 'PLC', 'NV', 'SA', 'AG', 'SE', 'USA', 'US', 'II', 'III', 'IV', 'REIT', 'ETF']);

const upperWord = (w) => !/[a-z]/.test(w.replace(/^Mc/, ''));

function titleWord(word, first) {
  const m = word.match(/^([^A-Za-z0-9&]*)(.*?)([^A-Za-z0-9&]*)$/);       // keep leading / trailing punctuation
  const [, pre, core, post] = m;
  if (!core) return word;
  const bare = core.replace(/\./g, '').toUpperCase();
  let out;
  if (WORDS.has(bare)) out = WORDS.get(bare) + (core.endsWith('.') ? '.' : '');
  else if (ACRONYM.has(bare) || /[0-9&]/.test(core) || /^([A-Z]\.)+[A-Z]?\.?$/i.test(core)) out = core.toUpperCase();
  else if (SMALL.has(bare) && !first) out = core.toLowerCase();
  else if (bare.length <= 3 && !SMALL.has(bare)) out = core.toUpperCase();
  else {
    out = core.split('-').map((part) => {
      const mc = part.match(/^(mc)(.+)$/i);
      if (mc) return 'Mc' + mc[2].charAt(0).toUpperCase() + mc[2].slice(1).toLowerCase();
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    }).join('-');
  }
  return pre + out + post;
}

// every name shown, trimmed and with runs of spaces collapsed (owner, 2026-10-24: SEC's name for Wells Fargo carries a
// run of spaces); the stored name stays as filed, since it is inside the statements fingerprint
export const tidyName = (name) => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : name);

export function displayName(name) {
  if (typeof name !== 'string' || !name.trim()) return name;
  const words = tidyName(name).split(' ');
  if (!words.every((w) => !/[A-Za-z]/.test(w) || upperWord(w))) return words.join(' ');   // mixed case: shown as filed, spaces tidied
  // each part of a slashed word on its own ("COMPANY/MN" -> "Company/MN": the state code stays an acronym)
  return words.map((w, i) => w.split('/').map((part, j) => titleWord(part, i === 0 && j === 0)).join('/')).join(' ');
}
