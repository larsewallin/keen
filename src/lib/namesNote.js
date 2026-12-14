// Whose names a file shows (Workstream 4 step 1). With accounts, decisions and signatures are recorded under the
// signed-in account; a name typed in a browser before accounts (an imported file) is not verified. Without accounts
// (local mode) every name is typed.
export function namesNote(file, remote) {
  if (!remote) return 'Requester and signer names are typed in this browser, not verified.';
  const base = 'Decisions and signatures are recorded under the signed-in account; a customer\'s name on a request you recorded is as you typed it.';
  return file?.imported ? `${base} Names on this score from before accounts were typed in a browser and are not verified.` : base;
}
