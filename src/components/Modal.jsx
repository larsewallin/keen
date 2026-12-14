// A modal dialog: focus moves to its close button, Tab stays inside, Esc or the backdrop closes it, and focus
// returns to whatever opened it. Used by the internal Test results page.
import { useEffect, useRef } from 'react';

export default function Modal({ title, onClose, children }) {
  const box = useRef(null);
  const close = useRef(onClose);   // the caller may pass a new function each render; the effect runs once
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    box.current?.querySelector('[data-close]')?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const list = [...(box.current?.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]') || [])];
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="modal-title">{title}</h2>
          <button type="button" className="btn btn-quiet btn-small" data-close onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}
