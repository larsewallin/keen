// Main navigation: a fixed sidebar on wide screens, a top bar with a menu drawer below 900px (app.css).
// The Internal section shows the links App passes (dev builds only, like the route).
import { useEffect, useRef, useState } from 'react';
import { href } from '../../lib/router.js';
import { NOTICE } from '../../content/about.js';
import { fill } from '../../content/aboutValues.js';
import { PRODUCT_NAME } from '../../content/product.js';
import { Logo } from './Logo.jsx';

export const NOT_A_RATING = fill(NOTICE.short);

const LINKS = [
  ['score', 'Score a company'],
  ['files', 'Scored companies'],
  ['connectors', 'Connectors'],
  ['docs', 'Documentation'],
  ['settings', 'Settings']
];


// `active`: the route name of the current page ('file' counts as Scored companies).
// `uploads`: an "Upload statements" link after Score a company: every signed-in user while it shows Coming soon
// (src/content/upload.js), else only when the server has the upload route on for the organisation (FILE_UPLOADS).
export default function Sidebar({ active, internal = null, account = null, uploads = false }) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const nav = useRef(null);
  const bar = useRef(null);
  const current = active === 'file' ? 'files' : active === 'home' ? 'score' : active;
  useEffect(() => { setOpen(false); }, [active]);
  // The phone drawer is modal: focus moves into it, Tab cycles between the menu button and its links,
  // the page behind is inert, and Esc closes it and returns focus to the button.
  useEffect(() => {
    if (!open) return undefined;
    const main = document.getElementById('main-content');
    main?.setAttribute('inert', '');
    const focusables = () => [button.current, ...(nav.current?.querySelectorAll('a[href], button') || [])]
      .filter((el) => el && el.offsetParent !== null);
    nav.current?.querySelector('.nav-link')?.focus();   // the drawer is displayed by now (effects run after commit)
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); button.current?.focus(); return; }
      if (e.key !== 'Tab') return;
      const list = focusables(); if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!list.includes(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); main?.removeAttribute('inert'); };
  }, [open]);
  // The drawer only exists below 900px; widening the window closes it.
  useEffect(() => {
    const mq = window.matchMedia?.('(min-width: 900px)');
    if (!mq) return undefined;
    const on = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const link = ([key, label, path = `/${key}`]) => (
    <a key={key} className="nav-link" href={href(path)}
       aria-current={current === key ? 'page' : undefined} onClick={() => setOpen(false)}>{label}</a>
  );
  return (
    <>
      <header ref={bar} className="topbar">
        <a className="brand" href={href('/files')}><Logo /><span className="brand-name">{PRODUCT_NAME}</span></a>
        <button ref={button} type="button" className="menu-button" aria-expanded={open} aria-controls="main-nav" onClick={() => {
          // the drawer opens under the top bar, wherever the beta banner above it has left the bar (owner, 2026-10-24)
          nav.current?.style.setProperty('--menu-top', `${Math.round(bar.current?.getBoundingClientRect().bottom ?? 56)}px`);
          setOpen(!open);
        }}>
          {open ? 'Close' : 'Menu'}
        </button>
      </header>
      <nav ref={nav} id="main-nav" aria-label="Main" className={`sidebar${open ? ' open' : ''}`}>
        <a className="brand" href={href('/files')}><Logo /><span className="brand-name">{PRODUCT_NAME}</span></a>
        <div className="nav-group">{(uploads ? [LINKS[0], ['upload', 'Upload statements'], ...LINKS.slice(1)] : LINKS).map(link)}</div>
        {internal && (
          <div className="nav-group">
            <div className="nav-heading">{internal.heading}</div>
            {internal.links.map(([path, key, label]) => link([key, label, path]))}
          </div>
        )}
        {account && (
          <div className="nav-group nav-account">
            <div className="nav-heading">Signed in</div>
            <span className="nav-email">{account.email}</span>
            <button type="button" className="nav-link nav-signout" onClick={account.onSignOut}>Sign out</button>
          </div>
        )}
        <div className="nav-note">{NOT_A_RATING}</div>
      </nav>
    </>
  );
}
