# File's Supabase project ("file-credit", production)

There is one Supabase project for File, and it is production: there is no staging. So:

- Every migration is committed here (`migrations/`), shown for review before it runs, and has a written rollback
  (`rollbacks/<same name>.rollback.sql`).
- Before every migration: take a data export, kept **outside** the repo.
- Never drop or rewrite a column that holds signed scores, requests or evidence; only add.
- Live tests use dedicated test organisations and users (`is_test`), deleted afterwards.
- Free plan: the project pauses after a week without use; restore it from the dashboard. No workaround. (Supabase Pro is planned before the public switch; owner, 2026-11-08.)

## One-time setup (you run these)

```sh
supabase login                                   # opens the browser
supabase link --project-ref yourprojectref000000  # file-credit; asks for the database password
```

File's settings use names no other project uses, so CreditPilot's `SUPABASE_*` variables in a shell can never be
picked up: `FILE_SUPABASE_URL`, `FILE_SUPABASE_ANON_KEY` (both reach the browser) and `FILE_SUPABASE_SERVICE_ROLE_KEY`
(server only), in `.env.local` for dev and in Vercel for deploys (`.env.local.example`). The app, the server functions,
Vite and every script check that the URL's project ref is `yourprojectref000000` and refuse to run otherwise, naming the
wrong ref (`src/lib/fileProject.js`).

## The daily data export: one command (owner, 2026-11-09)

```sh
cd ~/Desktop/file-credit && npm run db:export
```

Run it in your own terminal, not through Claude. It checks that the CLI is linked to file-credit, asks for the database
password without showing it (from the dashboard, Project Settings -> Database; or set `PGPASSWORD` first), and writes
`~/file-credit-backups/<YYYYMMDD-HHMM>-schema.sql` and `-data.sql` (the public, auth and storage schemas; files readable
by you only) with the local `pg_dump` (Homebrew `libpq`, version 17 or later). It prints the two file names and sizes,
never the password. `FILE_BACKUP_DIR` writes elsewhere. The same export is the one taken before each migration (below).

## Before each migration: data export (outside the repo)

```sh
mkdir -p ~/file-credit-backups
supabase db dump --linked -f ~/file-credit-backups/$(date +%Y%m%d-%H%M)-schema.sql
supabase db dump --linked --data-only --use-copy -f ~/file-credit-backups/$(date +%Y%m%d-%H%M)-data.sql
```

(On a fresh project the data dump is empty; take it anyway, so the habit is in place.)

**Recorded exception (2026-10-14, the owner's decision):** the first migration, `20261013120000_file_initial.sql`, was applied without an export. The database then held no File tables and no data except the owner's auth user, and `supabase db dump` needed Docker, which was not installed. From the next migration on, the export is required (local `pg_dump`, below).

`supabase db dump` runs `pg_dump` in Docker. Without Docker Desktop, use the local `pg_dump` (Homebrew `libpq`, version 17 or later) with the database password from the dashboard. Run it in your own terminal, not through Claude, so the password stays out of any transcript:

```sh
cd ~/Desktop/file-credit
mkdir -p ~/file-credit-backups; TS=$(date +%Y%m%d-%H%M)
read -s PGPASSWORD && export PGPASSWORD     # paste the database password, then Enter (nothing is echoed)
pg_dump "$(cat supabase/.temp/pooler-url)" -n public -n auth -n storage --schema-only -f ~/file-credit-backups/$TS-schema.sql
pg_dump "$(cat supabase/.temp/pooler-url)" -n public -n auth -n storage --data-only   -f ~/file-credit-backups/$TS-data.sql
unset PGPASSWORD; ls -la ~/file-credit-backups
```

`-n storage` since 2026-10-21 (the owner): the `evidence` bucket and its objects' records are in the `storage` schema. The documents themselves are files in Storage, not rows, and are not in the export.

## Apply a migration (after review)

**Never run `supabase db push` directly.** Use the npm scripts: they first check with `supabase projects list` that the
linked project is file-credit (`yourprojectref000000`), and that `supabase/.temp/project-ref` agrees, and stop
otherwise without touching any database (`scripts/db.mjs`).

```sh
npm run db:dry-run                               # lists what would run
npm run db:push                                  # the CLI asks for confirmation
```

## Roll back (only as written in the rollback file; read its warning first)

Paste the rollback file into the dashboard's SQL editor, or run it with `psql "<connection string from the dashboard,
Project Settings -> Database>" -f supabase/rollbacks/<name>.rollback.sql`.
