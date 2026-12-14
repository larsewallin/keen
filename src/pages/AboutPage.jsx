// Documentation: reference documentation, rendered from src/content/aboutDocument.js (wording from about.js, numbers from
// the engine and the generated data files). No scoring text or number lives here; the same document renders
// docs/documentation.md (scripts/about-copy.mjs).
// Documentation restructure (owner, 2026-10-28): a contents list that stays in view on a wide screen and folds on a phone;
// long tables and the industry blocks folded until opened; each defined term on its first use in a section opens its
// definition in a popover (hover with a mouse, tap or Enter otherwise; Escape closes it; a screen reader reads it as the
// term's description).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as C from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { aboutDocument, linkDocument, definitionsFor, industrySlug, SECTION_ALIASES } from '../content/aboutDocument.js';
import { SUBSECTORS } from '../../scoring-engine/index.js';
import { Footer } from '../components/ui.jsx';
import './about.css';

const UI = C.ABOUT_PAGE, I = UI.industry;
// tables longer than this open folded (owner, 2026-10-28: long tables collapsed by default)
const FOLD_ROWS = 8;
const Soon = () => <span className="pill pill-filed about-soon">{C.COMING_SOON}</span>;

// ---- the definition popover ----
let DEFS = null;
const defOf = (id) => { DEFS ??= Object.fromEntries(definitionsFor(aboutDocument()).map((d) => [d.id, d])); return DEFS[id]; };
function Term({ id, text }) {
  const d = defOf(id);
  const [open, setOpen] = useState(false), [hover, setHover] = useState(false);
  const tip = useId(), wrap = useRef(null), pop = useRef(null);
  const shown = open || hover;
  // keep the popover inside the window: shift it left by what it would overflow on the right
  useLayoutEffect(() => {
    const p = pop.current;
    if (!shown || !p) return;
    p.style.left = '0px';
    const r = p.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 8);
    if (over > 0) p.style.left = `${-Math.min(over, r.left - 8)}px`;
  }, [shown]);
  // a tap elsewhere or Escape closes it
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!d) return text;
  return (
    <span className="term" ref={wrap} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(false); }}>
      <button type="button" className="term-btn" aria-expanded={shown} aria-describedby={tip} onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setHover(false); } }}>
        {text}<span className="term-i" aria-hidden="true">i</span>
      </button>
      <span role="tooltip" id={tip} ref={pop} className={`term-pop${shown ? ' term-pop-open' : ''}`}><strong>{d.term}.</strong> {d.text}</span>
    </span>
  );
}
// a string, or an array of strings and { id, text } parts (linkDocument)
function Txt({ v }) {
  if (!Array.isArray(v)) return v;
  return v.map((x, i) => (typeof x === 'string' ? x : <Term key={i} id={x.id} text={x.text} />));
}

// a short row heading ("85 to 100", a ticker, a code) stays on one line when a wide table squeezes its first column on a phone (2026-10-24)
const SHORT_ROW_HEAD = 14;
// a short cell with no space (a form name such as 10-K/A, a code) is kept on one line: 390 px wrapped it at its hyphen
const textOf = (c) => (Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? x : x.text)).join('') : String(c ?? ''));
const isToken = (c) => { const t = textOf(c); return t.length > 0 && t.length <= SHORT_ROW_HEAD && !/\s/.test(t); };
function Table({ b }) {
  const num = new Set(b.num || []);
  const table = (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={`Table: ${b.head.map(textOf).join(', ')} (scrollable)`}>
      <table className="table about-table">
        <thead><tr>{b.head.map((h, i) => <th key={i} scope="col" className={num.has(i) ? 'num' : undefined}><Txt v={h} /></th>)}</tr></thead>
        <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row" className={String(c).length <= SHORT_ROW_HEAD ? 'nowrap' : undefined}>{c}</th> : <td key={j} className={[num.has(j) && 'num', isToken(c) && 'nowrap'].filter(Boolean).join(' ') || undefined}><Txt v={c} /></td>))}</tr>)}</tbody>
      </table>
    </div>
  );
  if (b.rows.length <= FOLD_ROWS) return table;
  return <details className="about-fold"><summary>{UI.tableShow(b.rows.length)}</summary>{table}</details>;
}
const Dl = ({ items }) => <dl className="about-dl">{items.map(([t, d]) => <div key={t}><dt>{t}</dt><dd><Txt v={d} /></dd></div>)}</dl>;

// one industry: folded until opened; each sub-sector with its industry risk and its benchmarks and points by category
function Industry({ b, open }) {
  return (
    <details className="about-industry" id={`about-ind-${b.id}`} open={open || undefined}>
      <summary><span className="about-industry-name">{b.name}</span> <span className="muted small">{b.sub}</span></summary>
      {b.subsectors.map((s) => (
        <section key={s.id} id={`about-sub-${s.id}`} className="about-subsector" aria-labelledby={`about-sub-${s.id}-h`}>
          <h4 id={`about-sub-${s.id}-h`}>{s.name}</h4>
          <p className="small">{s.risk}{s.note && <span className="muted"> {s.note}</span>}</p>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={`${s.name}: benchmarks and points (scrollable)`}>
            <table className="table about-table about-ind-table">
              <thead><tr><th scope="col">{I.ratio}</th><th scope="col" className="num">{I.points}<span className="about-ind-sub">{s.pointsSource}</span></th><th scope="col">{I.better}</th><th scope="col">{I.size}</th>
                {['excellent', 'good', 'fair', 'poor'].map((k) => <th key={k} scope="col" className="num">{I[k]}</th>)}</tr></thead>
              {s.categories.map((c) => (
                <tbody key={c.name}>
                  <tr className="about-ind-cat"><th scope="rowgroup" colSpan={8}>{c.name} <span className="muted">({c.points} {I.points.toLowerCase()})</span></th></tr>
                  {c.ratios.flatMap((r) => (r.rows.length ? r.rows : [null]).map((row, i) => (
                    <tr key={`${r.name}-${i}`}>
                      {i === 0 && <><th scope="row" rowSpan={r.rows.length || 1}>{r.name}{r.sub && <span className="about-ind-sub">{r.sub}</span>}</th><td className="num" rowSpan={r.rows.length || 1}>{r.points}</td><td rowSpan={r.rows.length || 1}>{r.better}</td></>}
                      {row ? <><td className="nowrap">{row.size}{row.note && <span className="about-ind-sub about-assessed">{row.note}</span>}</td>{row.values.map((v, j) => <td key={j} className="num nowrap">{v}</td>)}</> : <td colSpan={5} className="muted">{r.none}</td>}
                    </tr>
                  )))}
                </tbody>
              ))}
            </table>
          </div>
        </section>
      ))}
    </details>
  );
}

// a link to another section of the page (the 'see' block): scroll to it and move focus to its heading
const toSection = (e, id) => {
  e.preventDefault();
  document.getElementById(`about-${id}`)?.scrollIntoView({ block: 'start' });
  document.getElementById(`about-${id}-h`)?.focus({ preventScroll: true });
};
function Block({ b, openIndustry }) {
  switch (b.t) {
    case 'see': return <p className="small">{b.text}: {b.links.map(([t, id], i) => <span key={id}>{i ? ', ' : ''}<a href={`#about-${id}`} onClick={(e) => toSection(e, id)}>{t}</a></span>)}.</p>;
    case 'p': return <p><Txt v={b.text} /></p>;
    case 'ul': return <ul className="about-list">{b.items.map((t, i) => <li key={i}><Txt v={t} /></li>)}</ul>;
    case 'defs': return <dl className="about-dl about-defs">{b.items.map((d) => <div key={d.id} id={`about-def-${d.id}`} tabIndex={-1}><dt>{d.term}</dt><dd>{d.text}</dd></div>)}</dl>;
    case 'dl': return <Dl items={b.items} />;
    case 'h3': return <h3>{b.text}{b.soon && <> <Soon /></>}</h3>;
    case 'table': return <Table b={b} />;
    case 'entry': return <div className="about-entry"><h4>{b.title} <span className="muted about-pts">{b.sub}</span></h4><Dl items={b.dl} /></div>;
    case 'industry': return <Industry b={b} open={openIndustry === b.id} />;
    default: return null;
  }
}

export default function AboutPage({ section, group }) {
  const doc = useMemo(() => linkDocument(aboutDocument()), []);
  const target = SECTION_ALIASES[section] ?? section;
  // a link from a score opens its sub-sector's industry: #/docs/industries/<sub-sector>
  const openIndustry = target === 'industries' && SUBSECTORS[group] ? industrySlug(SUBSECTORS[group].industry) : null;
  const [tocOpen, setTocOpen] = useState(false);
  const [current, setCurrent] = useState(doc[0].id);
  // #/docs/<section>: open at that section, or at the sub-sector, after the shell's scroll to the top.
  useEffect(() => {
    if (!target) return undefined;
    const t = setTimeout(() => (document.getElementById(openIndustry ? `about-sub-${group}` : `about-${target}`) ?? document.getElementById(`about-${target}`))?.scrollIntoView({ block: 'start' }), 0);
    return () => clearTimeout(t);
  }, [target, group, openIndustry]);
  // the contents list marks the section being read: the last one whose top has passed the top fifth of the window
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const line = window.innerHeight * 0.2;
      let at = doc[0].id;
      for (const s of doc) { const el = document.getElementById(`about-${s.id}`); if (el && el.getBoundingClientRect().top <= line) at = s.id; }
      setCurrent(at);
    };
    const on = () => { if (!frame) frame = requestAnimationFrame(read); };
    window.addEventListener('scroll', on, { passive: true });
    read();
    return () => { window.removeEventListener('scroll', on); if (frame) cancelAnimationFrame(frame); };
  }, [doc]);
  // The router owns the URL hash, so the contents links scroll and move focus to the heading instead of changing it.
  const jump = (e, id) => {
    e.preventDefault();
    setTocOpen(false);
    document.getElementById(`about-${id}`)?.scrollIntoView({ block: 'start' });
    document.getElementById(`about-${id}-h`)?.focus({ preventScroll: true });
  };
  return (
    <>
      <div className="page-head"><div><h1>{fill(UI.title)}</h1><div className="meta">{fill(UI.subtitle)}</div></div></div>
      <div className="docs-layout">
        <nav className="card about-toc" aria-label={UI.contents}>
          <h2 className="about-toc-h">
            <button type="button" className="about-toc-toggle" aria-expanded={tocOpen} aria-controls="about-toc-list" onClick={() => setTocOpen((o) => !o)}>
              {UI.contents}<span className="about-toc-chev" aria-hidden="true">{tocOpen ? '−' : '+'}</span>
            </button>
            <span className="about-toc-label">{UI.contents}</span>
          </h2>
          <ol id="about-toc-list" className={tocOpen ? 'about-toc-open' : undefined}>
            {doc.map((s, i) => <li key={s.id}><a href={`#about-${s.id}`} aria-current={current === s.id ? 'location' : undefined} onClick={(e) => jump(e, s.id)}>{i + 1}. {s.title}{s.soon && <span className="about-toc-soon"> · {C.COMING_SOON}</span>}</a></li>)}
          </ol>
        </nav>
        <div className="docs-body">
          {doc.map((s, i) => (
            <section key={s.id} id={`about-${s.id}`} className="card about-section" aria-labelledby={`about-${s.id}-h`}>
              <h2 id={`about-${s.id}-h`} tabIndex={-1}>{i + 1}. {s.title}{s.soon && <> <Soon /></>}</h2>
              {s.blocks.map((b, j) => <Block key={j} b={b} openIndustry={openIndustry} />)}
            </section>
          ))}
        </div>
      </div>
      <Footer />
    </>
  );
}
