# Portfolio Jobs

A resume-grounded job search workspace: upload a resume, scan live job boards, rank roles
against real evidence, prepare application kits, and schedule evening Excel digests.
Includes a truthful ATS resume builder and a superadmin user panel.

Live: **https://portoflio2277.duckdns.org/**
Sign in: **https://portoflio2277.duckdns.org/login**

---

## What it does

1. **Search** a resume against live roles from Remotive, Arbeitnow, Himalayas, Remote OK,
   Jobicy, We Work Remotely, Working Nomads, Naukri, JobSpy (Indeed), Lazee.dev and optional
   free-tier providers. Target roles are required; the resume scan offers clickable
   role suggestions (OpenRouter + public LinkedIn title sampling) without auto-filling
   the field. LinkedIn browser search runs after the MCP/API providers.
2. **Rank** each role by matching skills, title, location, seniority and recency. Missing
   requirements are shown as gaps, never inserted into the resume or cover letter. Junior
   searches accept 0–2 year ranges and 1+ roles, but reject 2+ and unknown experience unless
   the title is explicitly entry-level.
3. **Filter** by remote, location, seniority, keywords and internships only (intern,
   trainee, apprentice, graduate or fresher titles).
4. **Prepare** a cover letter and application kit grounded in the resume. Applications are
   submitted by the user on the employer's site.
5. **Digest** a saved search every 1–24 hours. Delivery is held for 6–9pm IST, duplicates
   are removed, and an Excel workbook with clickable apply links is emailed to the resume's
   email address. Best match is the top row.
6. **Tailor** a resume to one job description in the resume builder, with ATS keyword
   coverage, gaps, print/PDF output and a strict one-page skills PDF export.
7. **Accounts** with hashed passwords and 30-day sessions. Each account gets its own
   profiles, job runs, applications and alerts. Superadmins can create, disable, reset and
   delete users.

## Stack

- **Frontend:** React 19, Vite, TypeScript, React Router, Lucide, custom CSS.
- **Backend:** Node 24, Express 5, TypeScript (esbuild to `dist-server`), Multer.
- **AI:** LangChain.js via OpenRouter for cover letters, resume tailoring and profile
  heuristics. Deterministic fallbacks work without a key.
- **Jobs:** Remotive, Arbeitnow, Himalayas, Remote OK, Jobicy, We Work Remotely, Working
  Nomads, a self-hosted Naukri scraper, a local JobSpy MCP server (Indeed),
  Lazee.dev's Jobs MCP (tech roles), LinkedIn via HasData's Google SERP
  (`LINKEDIN_SHORTLIST_QUOTA` reserves shortlist slots so LinkedIn roles are not dropped),
  plus optional JSearch, TheirStack, Hirebase, SerpAPI, Careerjet and Indeed via HasData.
- **Storage:** JSON files under `data/` — accounts, job runs, applications, alerts and
  outbox sheets. No external database required.
- **Email:** SMTP or Resend for job-alert workbooks.

## Local run

```bash
git clone https://github.com/ItzArrav/portfolio-studio.git
cd portfolio-studio
npm install
npm run build
npm start
```

Open http://localhost:3002. No `.env` is required for a first run. The first boot creates
the superadmin `Cool_Arrav` and prints a generated password in the log. Set
`AUTH_PASSWORD` in `.env` before first boot to choose your own.

For development:

```bash
npm install
npm run dev     # Vite on :5173, API on :3002
```

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | no | Seed the first superadmin. Password is hashed in `data/users.json`. |
| `OPENROUTER_API_KEY` | recommended | Server-side LLM key for cover letters and resume tailoring. |
| `OPENROUTER_BASE_URL` | no | Defaults to `https://openrouter.ai/api/v1` |
| `LLM_MODEL` | no | Defaults to `openai/gpt-4o-mini` |
| `ROLE_SUGGESTION_MODEL` | no | OpenRouter model for resume role suggestions. Defaults to `LLM_MODEL`. |
| `GEMINI_API_KEY` | recommended | Direct Google AI Studio Gemini key for resume generation. Free key: https://aistudio.google.com/apikey |
| `GEMINI_MODEL` | no | Defaults to `gemini-2.5-flash`. |
| `LINKEDIN_ROLE_SCRAPE` | no | Sample public LinkedIn titles for role suggestions. Default `true`. |
| `LINKEDIN_BROWSER_ENABLED` | no | Browser-backed LinkedIn job search. Default `true`. |
| `TOKEN_ENCRYPTION_KEY` | no | Base64 32-byte key for OAuth/TOTP encryption. Auto-generated in `data/token-key` if unset. |
| `BACKUP_SSH_TARGET` | no | Optional rsync destination for nightly backups. |
| `BACKUP_REMOTE` | no | Optional rclone destination for nightly backups. |
| `BACKUP_RETENTION_DAYS` | no | Local backup retention, default `14`. |
| `PUBLIC_URL` | no | Absolute URL used in generated links. |
| `PORT` / `HOST` | no | Defaults to `3002` / `127.0.0.1` |
| `DATA_DIR` | no | Defaults to `./data` |
| `SMTP_HOST` / `SMTP_PORT` | no | SMTP server for outreach and job-alert emails. |
| `SMTP_USER` / `SMTP_PASS` | no | SMTP login (use an app password). |
| `MAIL_FROM` | no | From header for outreach and alert emails (defaults to `SMTP_USER`). |
| `RESEND_API_KEY` | no | Resend transport instead of SMTP. |
| `ALERT_TIMEZONE` | no | Delivery timezone, default `Asia/Kolkata`. |
| `ALERT_WINDOW_START` / `ALERT_WINDOW_END` | no | Local delivery window, default `18`–`21`. |
| `HEALTH_EMAIL` | recommended | Recipient for the weekly API health report. Defaults to `SMTP_USER`. |
| `HEALTH_REPORT_DAY` | no | Day of week, `1` = Monday (default). |
| `HEALTH_REPORT_HOUR` | no | Local send hour, default `9`. |
| `HEALTH_REPORT_TIMEZONE` | no | Default `Asia/Kolkata`. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | no | Seed credentials. |
| `STUDIO_KEY` | no | Optional machine key, only when `ALLOW_STUDIO_KEY=true`. |
| `ALLOW_STUDIO_KEY` | no | Defaults to `false`. |

Lazee.dev Jobs MCP is free for 100 calls/month. Open `/api/lazee/connect` while signed
in, approve access on lazee.dev, and the token is stored locally and refreshed
automatically. Its tech-role catalog is used only when it has matches.

Optional job providers with free monthly tiers: `JSEARCH_API_KEY` (200 requests/month),
`THEIRSTACK_API_KEY` (200 API credits/month), `HIREBASE_API_KEY` (1,000 jobs/month),
`SERPAPI_KEY` (250 searches/month), `CAREERJET_AFFID` (free publisher API) and
`HASDATA_API_KEY` (100 calls/month).
They are skipped automatically when absent.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Landing page |
| `/login` | Sign in / create account |
| `/studio` | Job search — main workspace |
| `/studio/jobs` | Same job search (legacy link) |
| `/studio/resume` | Resume builder |
| `/studio/users` | Superadmin user management |
| `/studio/workspace` | Interviews, resume versions, saved searches, email templates |

Old `/portfolio` and `/p/<slug>` links redirect to the home page.

## API

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/health` | status and LLM availability |
| `GET` | `/api/health/report` | last weekly provider health report (superadmin) |
| `POST` | `/api/health/report/run` | run and email a health report now (superadmin) |
| `GET` | `/api/lazee/connect` | start Lazee.dev OAuth (signed-in user) |
| `GET` | `/api/lazee/callback` | OAuth callback for Lazee.dev |
| `GET` | `/api/lazee/status` | Lazee.dev connection status |
| `POST` | `/api/auth/login` | account session |
| `POST` | `/api/auth/register` | create account |
| `GET` | `/api/auth/me` | current account |
| `POST` | `/api/auth/logout` | clear session |
| `POST` | `/api/jobs/scan` | resume → suggested target roles (no search) |
| `POST` | `/api/jobs/search` | resume + preferences → ranked matches |
| `POST` | `/api/jobs/search/stream` | SSE search with live source progress |
| `GET` | `/api/applications/export.csv` | download all applications as CSV |
| `GET` | `/api/auth/2fa/status` | current user 2FA status |
| `POST` | `/api/auth/2fa/setup` | start TOTP setup |
| `POST` | `/api/auth/2fa/enable` | enable TOTP with a code |
| `POST` | `/api/auth/2fa/disable` | disable TOTP with a code |
| `POST` | `/api/jobs/cover` | cover letter and application kit |
| `POST` | `/api/applications/auto` | prepare kits for top matches (does not submit) |
| `GET` | `/api/applications` | application tracker |
| `PATCH` | `/api/applications/:id` | status or cover letter |
| `POST` | `/api/applications/:id/outreach` | email a recruiter from the user's mailbox |
| `GET` | `/api/track/apply/:token` | logs an Excel/email Apply click and redirects (public) |
| `GET` | `/api/outreach/open/:token.gif` | 1×1 open-tracking pixel (public) |
| `POST` | `/api/outreach/reply` | inbound reply webhook (`x-webhook-secret`) |
| `POST` | `/api/applications/:id/outreach/:outreachId/reply` | mark an outreach as replied |
| `GET` | `/api/analytics` | funnel, sources, outreach and daily-goal stats |
| `GET` / `PUT` | `/api/preferences` | daily application target |
| `POST` | `/api/github/projects` | rank a public GitHub profile’s repos against a JD |
| `GET` / `POST` | `/api/interviews` | interview tracker |
| `PATCH` / `DELETE` | `/api/interviews/:id` | update or delete an interview |
| `GET` | `/api/interviews/calendar.ics` | calendar feed for all interviews |
| `GET` / `POST` | `/api/resume-versions` | saved tailored resumes |
| `DELETE` | `/api/resume-versions/:id` | delete a resume version |
| `GET` / `POST` | `/api/saved-searches` | saved searches |
| `DELETE` | `/api/saved-searches/:id` | delete a saved search |
| `POST` | `/api/saved-searches/:id/run` | rerun a saved search |
| `GET` / `POST` | `/api/email-templates` | outreach templates |
| `PATCH` / `DELETE` | `/api/email-templates/:id` | edit or delete a template |
| `GET` / `POST` / `DELETE` | `/api/skills` | user-confirmed extra matching skills |
| `DELETE` | `/api/seen` | clear the per-user seen-jobs history |
| `POST` | `/api/resume/build` | tailored resume |
| `GET` | `/api/job-alerts` | scheduled alerts |
| `POST` | `/api/job-alerts` | create alert |
| `PATCH` | `/api/job-alerts/:id` | pause/resume, interval, floor |
| `DELETE` | `/api/job-alerts/:id` | delete alert |
| `POST` | `/api/job-alerts/:id/run` | run and email now |
| `GET` | `/api/job-alerts/:id/sheet` | latest Excel workbook |
| `GET` | `/api/hasdata/status` | whether `HASDATA_API_KEY` is configured |
| `POST` | `/api/hasdata/scrape` | scrape a public page via HasData |
| `GET` | `/api/hasdata/serp` | Google SERP via HasData |
| `GET` | `/api/hasdata/maps` | Google Maps search via HasData |
| `GET` | `/api/hasdata/amazon/search` | Amazon search via HasData |
| `GET` | `/api/hasdata/amazon/product` | Amazon product via HasData |
| `GET` | `/api/hasdata/zillow/listing` | Zillow listings via HasData |
| `GET` | `/api/hasdata/zillow/property` | Zillow property via HasData |
| `GET` | `/api/admin/users` | superadmin only |
| `POST` | `/api/admin/users` | superadmin only |
| `PATCH` | `/api/admin/users/:id` | superadmin only |
| `DELETE` | `/api/admin/users/:id` | superadmin only |

## Deploy

The production instance runs behind Nginx with systemd:

```bash
npm run build
sudo systemctl restart portfolio
```

Logs: `journalctl -u portfolio -f`.

Nightly backups run from `deploy/portfolio-backup.timer` at **02:30** and keep 14 days
locally. Set `BACKUP_SSH_TARGET` or `BACKUP_REMOTE` for an offsite copy.

Storage lives in `data/` (mode 700/600): users, job runs, applications, alerts and outbox
workbooks. Back up that directory. Never commit `.env` or `data/`.

## Backup & migrate

A safe source backup excludes `data/`, `.env`, dependencies, builds and caches:

```bash
cd /opt/portfolio-studio
git bundle create /root/backups/portfolio-studio.bundle --all
tar --exclude='./data' --exclude='./.env' --exclude='./node_modules' \
  --exclude='./dist' --exclude='./dist-server' --exclude='./.cache' \
  -czf /root/backups/portfolio-studio-src.tar.gz .
```

A private migration archive must include `data/` and `.env`; keep it mode `600` and never
upload it to GitHub:

```bash
tar -czf /root/backups/portfolio-studio-private.tar.gz data .env
chmod 600 /root/backups/portfolio-studio-private.tar.gz
```

To restore on a new VPS: clone the repo, extract the private archive into the app directory,
run `npm install`, `npm run build`, install `deploy/portfolio.service`, and configure Nginx.
GitHub pushes require a PAT or SSH key with write access to the repository.

## Notes

- Job alerts need SMTP or Resend for delivery. Without either, the Excel sheet is saved to
  `data/outbox/` and can be downloaded from the Studio.
- HasData is server-side only: `HASDATA_API_KEY` is read from `.env` and sent exclusively to
  `api.hasdata.com`. Browser code never sees the key. Scraping routes are documented above.
- Email uses the single SMTP/Resend account configured in `.env`. Outreach sends from
  `MAIL_FROM` (or `SMTP_USER`), and job digests use the same transport. There are no
  per-user mailbox credentials.
- Outreach emails include a 1×1 open pixel and are marked replied manually in the kit, or by
  POSTing `{ "token": "…" }` to `/api/outreach/reply` with `x-webhook-secret`. Set
  `OUTREACH_WEBHOOK_SECRET` to enable the webhook.
- Naukri scraping depends on the self-hosted MCP scraper and can break if Naukri changes.
- Applications are retained for 1 year; job runs for 90 days. Use the Applications CSV
  export for a permanent copy.
- Lazee OAuth tokens and TOTP secrets are encrypted at rest with AES-256-GCM.
- Two-factor authentication is optional per account and available from Users → Account security.
- The weekly API health report checks the configured job providers, MCP services, LLM,
  Naukri scraper and email transport. It emails working/failing/disabled counts with the
  reason for every failure. Disabled providers are not counted as failures.
- Resume role suggestions use OpenRouter with the heuristic extractor as a fallback. Results
  are cached for 30 minutes per resume text to avoid repeated model calls.
- Resume generation tries direct Gemini (`GEMINI_API_KEY`), then Gemini through OpenRouter,
  then GPT-4o-mini. If all are unavailable it returns the deterministic base-preserving
  fallback and the UI says so.
- Always complete the final application on the employer's site.
