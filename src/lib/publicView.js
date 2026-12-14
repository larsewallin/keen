// The public score (owner, 2026-11-08): a signed-out visitor's read-only view of a file. The file pages read this context
// and, inside it, show the sign-up line where a feature needs an account, and link their tabs under #/company/<ticker>.
import { createContext, useContext } from 'react';

export const PublicView = createContext(null);   // { ticker } on the public score, null everywhere else
export const usePublicView = () => useContext(PublicView);
export const PUBLIC_TABS = ['score', 'statements', 'sources'];
// a file tab's address: the public score's, or the signed-in file's
export const tabPath = (file, tab, pub) => (pub ? `/company/${pub.ticker}/${tab}` : `/file/${file.file_id}/${tab}`);
