// The reload prompt (owner, 2026-10-28): this page runs an earlier version of the app than the server, found by the
// version check or a score computed under a newer revision (src/lib/appVersion.js). No score is shown or changed by it.
import { useEffect, useSyncExternalStore } from 'react';
import { Notice } from './ui.jsx';
import { RULES_TEXT } from '../content/about.js';
import { fill } from '../content/aboutValues.js';
import { holdScoreNotice, markUpdated, reloadPage, subscribeUpdate, updateState } from '../lib/appVersion.js';

const ReloadButton = () => <p style={{ margin: 0 }}><button type="button" className="btn btn-small" onClick={reloadPage}>{RULES_TEXT.reload}</button></p>;

// app-wide, above every page; hidden while a score shows its own reload notice
export function UpdateNotice() {
  const s = useSyncExternalStore(subscribeUpdate, updateState, updateState);
  if (!s.updated || s.scoreNotices > 0) return null;
  return <Notice kind="info" title={fill(RULES_TEXT.updatedApp)} role="status"><ReloadButton /></Notice>;
}

// on a score computed under a newer revision than this page's: in place of the older-rules notice
export function NewerScoreNotice() {
  useEffect(() => { markUpdated(); return holdScoreNotice(); }, []);
  return <Notice kind="warn" title={fill(RULES_TEXT.updated)} role="status"><ReloadButton /></Notice>;
}
