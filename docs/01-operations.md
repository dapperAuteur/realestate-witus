# Operations runbook: the commands the owner runs

Everything here runs from the repository root on the owner's machine. Nothing here prints a secret, and this
file never holds one: values come from the Neon console or the Neon CLI, piped straight to where they are used.

## Production migrations

### The usual way: automatic

`.github/workflows/migrate-production.yml` migrates production after every push to `main` that changes
`src/db/migrations/**` or `drizzle.config.ts`, and on demand: GitHub, **Actions**, **Migrate production
database**, **Run workflow** (branch `main`). It runs `pnpm db:migrate:prod`, which is `drizzle-kit migrate`
with `DB_MIGRATE_PROD=1`. In that mode `drizzle.config.ts` reads `STORAGE_DATABASE_URL` from the shell only and
loads no `.env` file, so nothing in `.env.local` can stand in for the production string. The workflow passes
its secret under that name.

The run's summary page shows how many migration files the repo has, how many rows
`drizzle.__drizzle_migrations` holds, and whether the newest row is the repo's latest migration. A second run
changes nothing: drizzle-kit applies only migrations newer than the newest recorded one.

It needs one repository secret, `NEON_DIRECT_URL`, set once without the value appearing on screen. The Neon
project is `real-estate-witus-db`, id `soft-rain-64988188` (the same id is the repository variable
`NEON_PROJECT_ID`):

```sh
neon connection-string main --project-id soft-rain-64988188 | gh secret set NEON_DIRECT_URL --repo dapperAuteur/realestate-witus
```

`neon connection-string` prints the direct (unpooled) string unless `--pooled` is given; migrations use the
direct one. If the production branch is not named `main`, `neon branches list --project-id soft-rain-64988188`
shows its name. If the CLI says the stored session was rejected, run `neon login` first. With no secret set,
the job stops at its first step with an error naming this section.

Vercel deploys the same push in parallel, so keep migrations additive (new tables, new nullable columns): the
old code keeps working while the job runs, and pages that need the new table answer 500 only until it
finishes (about a minute, most of it the install).

### The fallback: by hand from the laptop

Use it when the workflow cannot run (GitHub Actions down, the secret not set yet). Hand the value to the one
command and nothing else:

```sh
cd /Users/bam/Code_NOiCloud/ai-builds/claude/realestate-witus
STORAGE_DATABASE_URL="$(neon connection-string main --project-id soft-rain-64988188)" pnpm db:migrate:prod
```

Without the Neon CLI: Neon console, project `real-estate-witus-db`, **Connect**, pooled connection **off**, copy the
string (its host has no `-pooler`), then run `read -rs STORAGE_DATABASE_URL`, paste, press Enter (nothing
echoes), and:

```sh
STORAGE_DATABASE_URL="$STORAGE_DATABASE_URL" pnpm db:migrate:prod
unset STORAGE_DATABASE_URL
```

Expected output: `Reading config file '.../drizzle.config.ts'`, `Using '@neondatabase/serverless' driver for
database querying`, then `[✓] migrations applied successfully!`. The same lines print when there was nothing
to apply. The script also sets `DOTENV_CONFIG_PATH=/dev/null`, because drizzle-kit loads a `.env` file on its own before the
config runs; without that setting a laptop run with a `.env` present could take the string from the file instead of the
shell. With no `STORAGE_DATABASE_URL` in the shell it stops with `db:migrate:prod reads
STORAGE_DATABASE_URL from the shell (no .env file) and it is not set.` and applies nothing.

To see what production has, with the same value in the shell:
`psql "$STORAGE_DATABASE_URL" -c "select id, created_at from drizzle.__drizzle_migrations order by id"`, and
compare the newest `created_at` with the last `when` in `src/db/migrations/meta/_journal.json`.

`pnpm db:migrate` (no `:prod`) is the local command: it loads `.env` and `.env.local` and migrates whatever
`STORAGE_DATABASE_URL` (or `DATABASE_URL`) they name.

### Not post-deploy steps

`pnpm seed:tenants` and `pnpm seed:demo` write tenant and demo rows from the laptop. They are not run after a
deploy and stay manual.
