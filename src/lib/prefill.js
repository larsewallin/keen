// A one-shot handoff from a flag's action on the Score tab to a form on the Adjustments tab (the "Leases" flag's "Add as
// additional debt", 2026-10-18): kept for this browser tab only (sessionStorage, with an in-memory fallback when storage is
// blocked) and taken once. Display only: nothing is entered until the user submits the form.
const KEY = 'file.prefill.v1';
let memory = null;
export function setDebtPrefill(fileId, debt) {
    const v = { fileId, debt };
    memory = v;
    try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked: the in-memory copy serves this page */ }
}
export function takeDebtPrefill(fileId) {
    let v = memory;
    try { const s = sessionStorage.getItem(KEY); if (s) v = JSON.parse(s); sessionStorage.removeItem(KEY); } catch { /* use the in-memory copy */ }
    memory = null;
    return v && v.fileId === fileId ? v.debt : null;
}
