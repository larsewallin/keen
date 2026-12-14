// Bootstrap and membership for File's Supabase project (production). Uses the service-role key from .env.local.
//   node scripts/file-admin.mjs whoami <email>                         the account, its organisations and admin flag
//   node scripts/file-admin.mjs invite <email> "<organisation name>" [--admin]
//                                                                        V1 beta: sends Supabase's invitation email to
//                                                                        <email> (sign-ups are disabled; only an admin
//                                                                        can create an account), then a new organisation
//                                                                        with that account as its user
//   node scripts/file-admin.mjs create-org "<organisation name>" <email> [--admin]
//                                                                        a new organisation with <email> as its user
//                                                                        (the account must exist)
//   node scripts/file-admin.mjs access-requests [--limit n]               the beta access requests from the sign-in page (newest
//                                                                         first; the owner's internal list)
//   node scripts/file-admin.mjs feedback [--limit n]                      the owner's internal list of file feedback (newest
//                                                                        first): when, organisation, ticker, revision,
//                                                                        kind, message (no user ids or emails are stored)
//   node scripts/file-admin.mjs evidence-remove <org_id> <evidence_id> "<reason>"
//   node scripts/file-admin.mjs document-remove <org_id> <upload_id> "<reason>"   (an uploaded document, on the organisation's request)
//                                                                        a document removed at the organisation's request
//                                                                        (Workstream 4 step 3): the object deleted from the
//                                                                        bucket, the record and hash kept, every citation
//                                                                        marked removed; the reason recorded
//   node scripts/file-admin.mjs invite-approver <email> <org_id>      an approver-only seat in an existing organisation
//                                                                        (Workstream 4 step 5): sends the invitation (or
//                                                                        uses the account if it exists and has no
//                                                                        organisation); reads files and approves Signed
//                                                                        scores, changes nothing else
//   node scripts/file-admin.mjs approval-rights <org_id> <email> on|off
//                                                                        lets a user of the organisation also approve (or
//                                                                        not); nobody approves their own signature or entries
//   The shared demo (owner, 2026-10-28; docs/demo-access-step0-2026-10.md; the address testers type is FILE_DEMO_EMAIL on
//   Vercel, never printed here):
//   node scripts/file-admin.mjs demo-create [<internal email>]          the demo user (its own fixed address, never mailed;
//                                                                        a random one under demo.keencredit.invalid when
//                                                                        none is given) and its organisation "Keen demo"
//   node scripts/file-admin.mjs demo-status                             the demo organisation, its scores, today's opens
//                                                                        against the cap, the terms accepted
//   node scripts/file-admin.mjs demo-reset                              a fresh demo organisation, the membership moved
//                                                                        (the old rows kept, unreachable), every demo
//                                                                        session ended
//   node scripts/file-admin.mjs demo-signout                            every demo session ended
//   node scripts/file-admin.mjs demo-export                             the demo terms acceptances as JSON (before a rollback)
// Prints ids and names only, never keys.
import { createClient } from '@supabase/supabase-js';
import { fileEnvFromFile } from './file-env.mjs';
import { SITE_URL } from '../src/content/product.js';
import { createSupabaseDb } from '../server/supabaseDb.js';
import { createFileService } from '../server/fileService.js';
import { DEMO_ORG_NAME, DEMO_DAILY_CAP_DEFAULT, nyDayStart } from '../server/demo.js';
import crypto from 'node:crypto';

const [cmd, ...rest] = process.argv.slice(2);
const env = fileEnvFromFile();
const sb = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function userByEmail(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const u = data.users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
    if (u) return u;
    if (data.users.length < 200) return null;
  }
  return null;
}

// Where the invitation link lands: Keen's site (FILE_SITE_URL overrides it). Always with the trailing slash: Supabase's
// Redirect URLs match https://keencredit.co/** , and the bare https://keencredit.co falls back to the Site URL (checked
// 2026-10-16).
const SITE = `${(process.env.FILE_SITE_URL || SITE_URL).replace(/\/+$/, '')}/`;

async function createOrg(name, u, admin) {
  const { data: org, error: e1 } = await sb.from('organisations').insert({ name }).select('id, name').single();
  if (e1) throw e1;
  const { error: e2 } = await sb.from('members').insert({ org_id: org.id, user_id: u.id, role: 'user' });
  if (e2) throw e2;
  if (admin) { const { error: e3 } = await sb.from('app_admins').upsert({ user_id: u.id }); if (e3) throw e3; }
  await sb.from('audit_log').insert({ user_id: null, org_id: org.id, action: 'organisation created (admin script)', detail: { member: u.id, admin } });
  return org;
}

if (cmd === 'invite') {
  const [email, name] = rest;
  const admin = rest.includes('--admin');
  if (!email || !name) { console.log('usage: invite <email> "<organisation name>" [--admin]'); process.exit(1); }
  if (await userByEmail(email)) { console.log('That email already has an account: use create-org to give it an organisation.'); process.exit(1); }
  const { data, error } = await sb.auth.admin.inviteUserByEmail(email, { redirectTo: SITE });
  if (error) { console.log(`Invitation refused: ${error.message}`); process.exit(1); }
  const org = await createOrg(name, data.user, admin);
  console.log(`Invitation sent. Organisation "${org.name}" (${org.id}) created with the invited account as its user${admin ? ' and an admin' : ''}. At first sign-in they accept the beta terms.`);
} else if (cmd === 'feedback') {
  const limit = rest.includes('--limit') ? Number(rest[rest.indexOf('--limit') + 1]) : 200;
  const { data, error } = await sb.from('file_feedback').select('created_at, org_id, file_id, ticker, scoring_revision, kind, message, organisations(name)').order('created_at', { ascending: false }).limit(limit);
  if (error) { console.log(`file_feedback: ${error.message}`); process.exit(1); }
  if (!data.length) console.log('No feedback yet.');
  for (const f of data) console.log(`${f.created_at.slice(0, 16)}  ${f.organisations?.name ?? f.org_id}  ${f.ticker} (rev ${f.scoring_revision ?? '?'})  ${f.kind === 'score_wrong' ? 'Score looks wrong' : 'Something is unclear'}\n  ${f.message.replace(/\s+/g, ' ')}\n  file ${f.file_id}`);
} else if (cmd === 'access-requests') {
  const limit = rest.includes('--limit') ? Number(rest[rest.indexOf('--limit') + 1]) : 200;
  const { data, error } = await sb.from('beta_access_requests').select('created_at, email, company, note').order('created_at', { ascending: false }).limit(limit);
  if (error) { console.log(`beta_access_requests: ${error.message}`); process.exit(1); }
  if (!data.length) console.log('No access requests yet.');
  for (const r of data) console.log(`${r.created_at.slice(0, 16)}  ${r.company}  ${r.email}${r.note ? `\n  ${r.note.replace(/\s+/g, ' ')}` : ''}`);
} else if (cmd === 'evidence-remove') {
  const [orgId, evidenceId, reason] = rest;
  if (!orgId || !evidenceId || !reason) { console.log('usage: evidence-remove <org_id> <evidence_id> "<reason>"'); process.exit(1); }
  const db = createSupabaseDb({ url: env.url, serviceKey: env.serviceKey });
  const service = createFileService({ db, evidence: { enabled: true }, secStatements: async () => { throw new Error('not used'); } });
  console.warn = () => {};
  const r = await service.removeEvidence({ orgId, evidenceId, reason, by: 'Keen (on the organisation\'s request)' });
  console.log(`Removed document ${r.evidence_id}: the object is deleted, its record and hash kept; ${r.marked} citation(s) marked removed.`);
} else if (cmd === 'document-remove') {
  const [orgId, uploadId, reason] = rest;
  if (!orgId || !uploadId || !reason) { console.log('usage: document-remove <org_id> <upload_id> "<reason>"'); process.exit(1); }
  const db = createSupabaseDb({ url: env.url, serviceKey: env.serviceKey });
  const service = createFileService({ db, secStatements: async () => { throw new Error('not used'); } });
  console.warn = () => {};
  const r = await service.removeDocumentUpload({ orgId, uploadId, reason, by: 'Keen (on the organisation\'s request)' });
  console.log(`Removed upload ${r.upload_id}: the object is deleted, its record, hash and readings kept; ${r.marked} file(s) marked removed.`);
} else if (cmd === 'invite-approver') {
  const [email, orgId] = rest;
  if (!email || !orgId) { console.log('usage: invite-approver <email> <org_id>'); process.exit(1); }
  const { data: org, error: eo } = await sb.from('organisations').select('id, name').eq('id', orgId).maybeSingle();
  if (eo || !org) { console.log('No organisation with that id.'); process.exit(1); }
  let u = await userByEmail(email), invited = false;
  if (u) {
    const { data: m } = await sb.from('members').select('org_id').eq('user_id', u.id);
    if (m?.length) { console.log('That account already belongs to an organisation (one per account): use approval-rights instead.'); process.exit(1); }
  } else {
    const { data, error } = await sb.auth.admin.inviteUserByEmail(email, { redirectTo: SITE });
    if (error) { console.log(`Invitation refused: ${error.message}`); process.exit(1); }
    u = data.user; invited = true;
  }
  const { error: e2 } = await sb.from('members').insert({ org_id: org.id, user_id: u.id, role: 'approver', can_approve: true });
  if (e2) { console.log(`members: ${e2.message}`); process.exit(1); }
  await sb.from('audit_log').insert({ user_id: null, org_id: org.id, action: 'approver added (admin script)', detail: { member: u.id } });
  console.log(`${invited ? 'Invitation sent. ' : ''}An approver-only seat in "${org.name}" (${org.id}): reads its files and approves Signed scores.`);
} else if (cmd === 'approval-rights') {
  const [orgId, email, onOff] = rest;
  if (!orgId || !email || !['on', 'off'].includes(onOff)) { console.log('usage: approval-rights <org_id> <email> on|off'); process.exit(1); }
  const u = await userByEmail(email);
  if (!u) { console.log('No account with that email.'); process.exit(1); }
  const { data: m } = await sb.from('members').select('role').eq('org_id', orgId).eq('user_id', u.id).maybeSingle();
  if (!m) { console.log('That account is not a member of the organisation.'); process.exit(1); }
  if (m.role !== 'user') { console.log('An approver-only seat always approves; approval-rights is for users.'); process.exit(1); }
  const { error } = await sb.from('members').update({ can_approve: onOff === 'on' }).eq('org_id', orgId).eq('user_id', u.id);
  if (error) { console.log(`members: ${error.message}`); process.exit(1); }
  await sb.from('audit_log').insert({ user_id: null, org_id: orgId, action: `approval rights ${onOff} (admin script)`, detail: { member: u.id } });
  console.log(`Approval rights ${onOff} for that user.`);
} else if (cmd === 'whoami') {
  const u = await userByEmail(rest[0] || '');
  if (!u) { console.log('No account with that email.'); process.exit(1); }
  const { data: m } = await sb.from('members').select('org_id, role, can_approve, organisations(name)').eq('user_id', u.id);
  const { data: a } = await sb.from('app_admins').select('user_id').eq('user_id', u.id).maybeSingle();
  console.log(JSON.stringify({ user_id: u.id, organisations: m, admin: !!a }, null, 2));
} else if (cmd === 'create-org') {
  const [name, email] = rest;
  const admin = rest.includes('--admin');
  if (!name || !email) { console.log('usage: create-org "<organisation name>" <email> [--admin]'); process.exit(1); }
  const u = await userByEmail(email);
  if (!u) { console.log('No account with that email: use invite <email> "<name>" instead.'); process.exit(1); }
  const org = await createOrg(name, u, admin);
  console.log(`Created organisation "${org.name}" (${org.id}); ${email} is its user${admin ? ' and an admin' : ''}.`);
} else if (cmd?.startsWith('demo-')) {
  const db = createSupabaseDb({ url: env.url, serviceKey: env.serviceKey, anonKey: env.anonKey });
  const demo = await db.demoUser();
  if (cmd === 'demo-create') {
    if (demo) { console.log(`A demo user exists already (organisation ${demo.orgId}): use demo-reset to clear it.`); process.exit(1); }
    const email = rest[0] || `demo-${crypto.randomBytes(6).toString('hex')}@demo.keencredit.invalid`;
    if (await userByEmail(email)) { console.log('That address already has an account: the demo user needs its own.'); process.exit(1); }
    const { data, error } = await sb.auth.admin.createUser({ email, email_confirm: true });
    if (error) { console.log(`createUser refused: ${error.message}`); process.exit(1); }
    const orgId = await db.demoNewOrganisation(data.user.id, DEMO_ORG_NAME);
    console.log(`Demo user ${data.user.id} created with organisation "${DEMO_ORG_NAME}" (${orgId}). Set FILE_DEMO_EMAIL on Vercel (Production) to the address testers will type, then redeploy.`);
  } else if (!demo) {
    console.log('No demo user: run demo-create first.'); process.exit(1);
  } else if (cmd === 'demo-status') {
    const { count: files } = await sb.from('files').select('file_id', { count: 'exact', head: true }).eq('org_id', demo.orgId).is('deleted_at', null);
    const opens = await db.countUserAudit(demo.id, 'open file', nyDayStart(new Date()));
    const { count: terms } = await sb.from('demo_terms_acceptances').select('id', { count: 'exact', head: true }).eq('user_id', demo.id);
    console.log(JSON.stringify({ user_id: demo.id, organisation: demo.orgId, scores: files ?? 0, opened_today_new_york: opens, daily_cap: `${DEMO_DAILY_CAP_DEFAULT} unless FILE_DEMO_DAILY_CAP is set on Vercel`, terms_accepted: terms ?? 0 }, null, 2));
  } else if (cmd === 'demo-reset') {
    const orgId = await db.demoNewOrganisation(demo.id, DEMO_ORG_NAME);
    await db.signOutUser(demo.email);
    console.log(`Demo cleared: new organisation ${orgId}; the old one (${demo.orgId}) keeps its rows and has no member. Every demo session is ended.`);
  } else if (cmd === 'demo-signout') {
    await db.signOutUser(demo.email);
    console.log('Every demo session is ended (testers sign in again with the demo address).');
  } else if (cmd === 'demo-export') {
    const { data, error } = await sb.from('demo_terms_acceptances').select('user_id, session_id, terms_version, source_hash, accepted_at').order('accepted_at', { ascending: true });
    if (error) { console.log(`demo_terms_acceptances: ${error.message}`); process.exit(1); }
    console.log(JSON.stringify(data, null, 1));
  } else { console.log('demo commands: demo-create [<internal email>] | demo-status | demo-reset | demo-signout | demo-export'); process.exit(1); }
} else {
  console.log('commands: invite <email> "<name>" [--admin] | whoami <email> | create-org "<name>" <email> [--admin] | access-requests | feedback | evidence-remove <org_id> <evidence_id> "<reason>" | document-remove <org_id> <upload_id> "<reason>" | invite-approver <email> <org_id> | approval-rights <org_id> <email> on|off | demo-create | demo-status | demo-reset | demo-signout | demo-export');
  process.exit(1);
}
