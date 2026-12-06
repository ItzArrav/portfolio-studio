# Portfolio Jobs

A resume-grounded job search workspace: upload a resume, scan live job boards, rank roles
against real evidence, prepare application kits, and schedule evening Excel digests.
Includes a truthful ATS resume builder and a superadmin user panel.

Live: **https://portfolio.myadbloc.duckdns.org/**
Sign in: **https://portfolio.myadbloc.duckdns.org/login**

---

## What it does

1. **Search** a resume against live roles from Remotive, Arbeitnow, Himalayas, Remote OK,
   Jobicy, We Work Remotely, Working Nomads, Naukri and optional paid providers.
2. **Rank** each role by matching skills, title, location, seniority and recency. Missing
   requirements are shown as gaps, never inserted into the resume or cover letter.
3. **Filter** by remote, location, seniority, keywords and internships only (intern,
   trainee, apprentice, graduate or fresher titles).
4. **Prepare** a cover letter and application kit grounded in the resume. Applications are
   submitted by the user on the employer's site.
5. **Digest** a saved search every 1–24 hours. Delivery is held for 6–9pm IST, duplicates
   are removed, and an Excel workbook with clickable apply links is emailed to the resume's
   email address. Best match is the top row.
6. **Tailor** a resume to one job description in the resume builder, with ATS keyword
   coverage, gaps and print/PDF output.
7. **Accounts** with hashed passwords and 30-day sessions. Each account gets its own
   profiles, job runs, applications and alerts. Superadmins can create, disable, reset and
   delete users.

## Stack

- **Frontend:** React 19, Vite, TypeScript, React Router, Lucide, custom CSS.
- **Backend:** Node 24, Express 5, TypeScript (`tsx`), Multer.
- **AI:** LangChain.js via OpenRouter for cover letters, resume tailoring and profile
  heuristics. Deterministic fallbacks work without a key.
- **Jobs:** Remotive, Arbeitnow, Himalayas, Remote OK, Jobicy, We Work Remotely, Working
  Nomads, a self-hosted Naukri scraper, plus optional JSearch, TheirStack, Hirebase, Mantiks,
  SerpAPI, Jooble, Careerjet and Indeed via HasData.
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
| `PUBLIC_URL` | no | Absolute URL used in generated links. |
| `PORT` / `HOST` | no | Defaults to `3002` / `127.0.0.1` |
| `DATA_DIR` | no | Defaults to `./data` |
| `SMTP_HOST` / `SMTP_PORT` | no | SMTP server for job-alert emails. |
| `SMTP_USER` / `SMTP_PASS` | no | SMTP login (use an app password). |
| `MAIL_FROM` | no | From header for alert emails. |
| `RESEND_API_KEY` | no | Resend transport instead of SMTP. |
| `ALERT_TIMEZONE` | no | Delivery timezone, default `Asia/Kolkata`. |
| `ALERT_WINDOW_START` / `ALERT_WINDOW_END` | no | Local delivery window, default `18`–`21`. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | no | Seed credentials. |
| `STUDIO_KEY` | no | Optional machine key, only when `ALLOW_STUDIO_KEY=true`. |
| `ALLOW_STUDIO_KEY` | no | Defaults to `false`. |

Optional job providers: `JSEARCH_API_KEY`, `THEIRSTACK_API_KEY`, `HIREBASE_API_KEY`,
`MANTIKS_API_KEY`, `SERPAPI_KEY`, `JOOBLE_API_KEY`, `CAREERJET_AFFID`, `HASDATA_API_KEY`.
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

Old `/portfolio` and `/p/<slug>` links redirect to the home page.

## API

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/health` | status and LLM availability |
| `POST` | `/api/auth/login` | account session |
| `POST` | `/api/auth/register` | create account |
| `GET` | `/api/auth/me` | current account |
| `POST` | `/api/auth/logout` | clear session |
| `POST` | `/api/jobs/search` | resume + preferences → ranked matches |
| `POST` | `/api/jobs/cover` | cover letter and application kit |
| `POST` | `/api/applications/auto` | prepare kits for top matches |
| `GET` | `/api/applications` | application tracker |
| `PATCH` | `/api/applications/:id` | status or cover letter |
| `POST` | `/api/resume/build` | tailored resume |
| `GET` | `/api/job-alerts` | scheduled alerts |
| `POST` | `/api/job-alerts` | create alert |
| `PATCH` | `/api/job-alerts/:id` | pause/resume, interval, floor |
| `DELETE` | `/api/job-alerts/:id` | delete alert |
| `POST` | `/api/job-alerts/:id/run` | run and email now |
| `GET` | `/api/job-alerts/:id/sheet` | latest Excel workbook |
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

Storage lives in `data/` (mode 700/600): users, job runs, applications, alerts and outbox
workbooks. Back up that directory. Never commit `.env` or `data/`.

## Notes

- Job alerts need SMTP or Resend for delivery. Without either, the Excel sheet is saved to
  `data/outbox/` and can be downloaded from the Studio.
- Naukri scraping depends on the self-hosted MCP scraper and can break if Naukri changes.
- Always complete the final application on the employer's site.
