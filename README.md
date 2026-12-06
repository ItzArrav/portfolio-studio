# Portfolio Studio

A resume-to-portfolio product: upload a CV, LangChain parses and indexes it, an
LLM detects the strongest specialisation, and the app renders a 3D personal site
built around that role — cloud infrastructure for a cloud engineer, an AI neural
mesh for an ML engineer, a chrome ribbon for a designer — with an AI twin that
answers client questions from the resume.

Landing: **https://portfolio.myadbloc.duckdns.org/**
Job search: **https://portfolio.myadbloc.duckdns.org/studio**
Live portfolio: **https://portfolio.myadbloc.duckdns.org/portfolio**
AI sample: **https://portfolio.myadbloc.duckdns.org/p/demo**
Cloud sample: **https://portfolio.myadbloc.duckdns.org/p/demo-cloud**

---

## What it does

1. **Upload** a PDF, DOCX, TXT or MD resume (or paste the text).
2. **Parse & index** — section-aware chunking (summary, experience, projects,
   skills, education, certifications) with company/role/period metadata, then
   embeddings stored alongside the profile. Chat uses hybrid retrieval:
   vector similarity + BM25 lexical matching, fused and diversified with MMR.
3. **Understand** — an LLM produces a Zod-validated portfolio object: identity,
   hero copy, skills, experience, projects, services, process, FAQ, SEO, and a
   `focus` direction.
4. **Direct** — the detected specialisation drives the whole art direction:
   - `cloud` / `security` → a live infrastructure constellation of nodes, server
     shells and travelling data packets.
   - `ai` / `data` → a dense neural mesh with pulsing signal paths.
   - `frontend` / `backend` / `mobile` → floating interface panels rendered as
     real canvas textures.
   - `design` → a chrome ribbon knot with an orbital ring system.
   - `product` / `fullstack` → the liquid chrome orb.
   It also changes the hero chips, section headings, toolkit label, default
   services and skill ordering. Auto-detection can be overridden with the
   **Positioning** selector in the Studio.
5. **Design** — React + Three.js renders the 3D portfolio with four palettes,
   responsive layout, motion and a resume-grounded chat twin.
6. **Publish** — one click gives `/p/<slug>` and can make it the homepage.
7. **Tailor** — the Resume Builder takes a base resume, a real job description
   and an optional latest project, then produces an ATS-aware resume with a
   truth check, matched keywords, gaps and print/PDF output. Freshers can add
   internships, practical experience or extra projects in the post-build
   editor; missing JD keywords can be added only after you confirm you have
   them, and the ATS score updates immediately.
8. **Convert** — the site has a project-brief form, and the Studio includes a
   protected client-briefs inbox for the leads it collects.
9. **Alert** — save a resume search as a scheduled job alert. Every 1–24 hours
   the server re-runs it, drops roles already sent, ranks the new ones, builds
   an Excel workbook (best match first, clickable apply links), and emails it to
   the address on the resume. Digests are held for the evening window
   (default 6–9pm IST). SMTP or Resend powers delivery; without either, the
   sheet is still generated in `data/outbox/` for download.

The generated site never invents employers, dates, projects or metrics. The
model is constrained to the resume and instructed to return empty arrays rather
than invent content. Services/FAQ/process are positioning copy derived from
real skills; stats are computed deterministically from the resume.

## Stack

- **Frontend:** React 19, Vite, TypeScript, Three.js / React Three Fiber, Drei,
  Framer Motion, Lenis, custom CSS design system, self-hosted fonts.
- **Art direction:** five procedural 3D scene families, selected from the
  resume's detected specialisation.
- **Backend:** Node 24, Express 5, TypeScript (`tsx`), Multer.
- **AI:** LangChain.js, OpenRouter (OpenAI-compatible chat + embeddings),
  `RecursiveCharacterTextSplitter`, `MemoryVectorStore`, SSE streaming chat.
- **Jobs:** Remotive, Arbeitnow, Himalayas, Remote OK, Jobicy, We Work Remotely,
  Working Nomads, a self-hosted **Naukri MCP scraper**, plus optional JSearch,
  TheirStack, Hirebase, Mantiks, SerpAPI, Jooble, Careerjet and Indeed via
  HasData (with keys).
- **Storage:** JSON database at `data/db.json` (profiles + vectors), leads at
  `data/leads.json`. No external database required.
- **Serving:** Nginx reverse proxy + Let's Encrypt, systemd, DuckDNS.

## Local development

```bash
git clone https://github.com/ItzArrav/portfolio-studio.git
cd portfolio-studio
npm install
npm run build
npm start
```

Open http://localhost:3002. No `.env` is required for a first run: the deterministic
fallback works without an LLM key, and the first boot prints a generated
superadmin password (username `Cool_Arrav`). To choose your own password, set
`AUTH_PASSWORD` in `.env` before the first boot.

For live AI, embeddings, email digests and provider keys, copy `.env.example` to
`.env` and fill only the services you use. `npm run dev` runs Vite on :5173 and
the API on :3002.

In development, open http://localhost:5173/login. The first boot creates the
Studio account from `AUTH_USERNAME` and `AUTH_PASSWORD`; the login page stores an HttpOnly
session cookie for 30 days. **Create an account** on the same page adds another
login. Each account gets its own profiles, job runs, applications and alerts;
older data without an owner belongs to the seeded primary account. Delete
`data/users.json` and restart to re-seed.

Studio routes:

| Route | Purpose |
| --- | --- |
| `/` | Public landing page |
| `/portfolio` | Public portfolio homepage |
| `/studio` | Job search — the main workspace |
| `/studio/jobs` | Same job search (legacy link) |
| `/studio/resume` | Resume builder — extra |
| `/studio/portfolio` | Portfolio builder — extra |
| `/login` | Account sign-in |

The navigation keeps **Job search** primary and puts the portfolio and resume
builders under **Extras**.

### Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | yes | Studio account seeded on first boot. Stored as a scrypt hash in `data/users.json`. |
| `STUDIO_KEY` | no | Optional machine key (header `x-studio-key`), only when `ALLOW_STUDIO_KEY=true`. The UI uses the account cookie. |
| `ALLOW_STUDIO_KEY` | no | Defaults to `false`; set `true` to allow the shared key for scripts. |
| `OPENROUTER_API_KEY` | recommended | Server-side OpenRouter key used for chat + embeddings. Never sent to the browser. |
| `OPENROUTER_BASE_URL` | no | Defaults to `https://openrouter.ai/api/v1` |
| `LLM_MODEL` | no | Defaults to `openai/gpt-4o-mini` |
| `EMBEDDING_MODEL` | no | Defaults to `openai/text-embedding-3-small` |
| `THEIRSTACK_API_KEY` | no | TheirStack job search (credits per job returned) |
| `THEIRSTACK_LIMIT` | no | Results per search, default 15 |
| `HIREBASE_API_KEY` | no | Hirebase jobs API (1 unit per job returned) |
| `HIREBASE_LIMIT` | no | Results per search, default 20 |
| `MANTIKS_API_KEY` | no | Mantiks hiring API (preview free, company jobs 1 credit) |
| `MANTIKS_MAX_COMPANIES` | no | Companies expanded per search, default 4 |
| `HASDATA_API_KEY` | no | HasData Indeed MCP (free 100 calls/month) |
| `JSEARCH_API_KEY` | no | JSearch (LinkedIn/Indeed/Glassdoor). RapidAPI key or OpenWeb Ninja `ak_` key |
| `SERPAPI_KEY` | no | Google Jobs aggregator (LinkedIn, Indeed, Naukri, …) |
| `JOOBLE_API_KEY` | no | Jooble API (India/global) |
| `CAREERJET_AFFID` | no | Careerjet affiliate API |
| `CAREERJET_LOCALE` | no | Careerjet locale, default `en_IN` |
| `CAREERJET_USER_IP` | no | Required by Careerjet; server IP if set |
| `PUBLIC_URL` | yes | Absolute URL used in published links |
| `PORT` / `HOST` | no | Defaults to `3002` / `127.0.0.1` |
| `DATA_DIR` | no | Defaults to `./data` |
| `SMTP_HOST` / `SMTP_PORT` | no | SMTP server for scheduled job-alert emails |
| `SMTP_USER` / `SMTP_PASS` | no | SMTP login (use an app password, not your normal password) |
| `MAIL_FROM` | no | From header for alert emails; defaults to `SMTP_USER` |
| `RESEND_API_KEY` | no | Resend transport for alerts (alternative to SMTP) |
| `ALERT_TIMEZONE` | no | Delivery timezone, default `Asia/Kolkata` |
| `ALERT_WINDOW_START` / `ALERT_WINDOW_END` | no | Local delivery window, default `18`–`21` (6–9pm) |

Without a key the product still works: a deterministic parser generates the
portfolio and local hash embeddings power retrieval. Quality is lower.

## Project map

```
src/
  pages/PortfolioPage.tsx     public portfolio composition
  pages/StudioPage.tsx        upload → analyse → review → publish UI
  pages/JobsPage.tsx          resume → live jobs → match → cover letter → tracker
  pages/ResumeBuilderPage.tsx JD + base resume + latest project → tailored resume
  components/three/           chrome 3D orb (lazy loaded)
  components/site/            nav, hero, sections, AI chat
  components/ui.tsx           reveal, marquee, tilt, counters
  shared/profile.ts           Zod schema shared by client + server
  styles/globals.css          full design system / themes / responsive
server/
  index.ts                    Express API, SSE chat, static hosting
  rag.ts                      extraction, chunking, embeddings, prompts, LLM
  store.ts                    JSON persistence + projections
public/
  sample-resume.txt           demo resume used by /p/demo and the studio
  fonts/                      self-hosted woff2
deploy/
  nginx-portfolio.conf        TLS vhost (replace domain if needed)
  portfolio.service           systemd unit
  setup-domain.sh             one-time DNS/TLS/server bootstrap notes
scripts/seed-demo.ts          generate and publish the demo profile
```

## API surface

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/health` | status, LLM availability, profile count |
| `GET` | `/api/site` | published homepage profile |
| `GET` | `/api/profile/:slug` | public profile; full draft with studio header |
| `POST` | `/api/analyze` | multipart resume or pasted text, optional `direction`, studio key |
| `POST` | `/api/publish` | publish + set homepage (studio key) |
| `PATCH` | `/api/profile/:id` | edit basics (studio key) |
| `DELETE` | `/api/profile/:id` | delete profile (studio key) |
| `POST` | `/api/chat` | SSE, retrieval-grounded answer |
| `GET` | `/api/leads` | client briefs inbox (studio key) |
| `POST` | `/api/leads` | project brief, stored locally |
| `POST` | `/api/jobs/search` | resume + preferences → live matches (studio key) |
| `POST` | `/api/jobs/cover` | cover letter + application kit, grounded in the resume |
| `POST` | `/api/resume/build` | JD + base resume + latest project → tailored ATS resume (studio key) |
| `GET` | `/api/applications` | application tracker |
| `PATCH` | `/api/applications/:id` | status or edited cover letter |
| `GET` | `/api/job-alerts` | scheduled alerts (studio key) |
| `POST` | `/api/job-alerts` | create an alert from a search run (studio key) |
| `PATCH` | `/api/job-alerts/:id` | pause/resume or change interval/floor (studio key) |
| `DELETE` | `/api/job-alerts/:id` | delete an alert (studio key) |
| `POST` | `/api/job-alerts/:id/run` | run now and send the Excel digest (studio key) |
| `GET` | `/api/job-alerts/:id/sheet` | download the latest workbook (studio key) |

Rate limits are in-memory per IP: 6 analyses/hour, 40 chats/hour, 10 leads/hour.
Uploads are capped at 8 MB. The public profile JSON excludes the resume text,
vectors, ATS analysis and source metadata.

## Deploy

The current deployment uses `portfolio.myadbloc.duckdns.org` (a wildcard
subdomain of the existing DuckDNS account). See `deploy/setup-domain.sh` for the
exact sequence; in short:

```bash
sudo cp deploy/portfolio.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now portfolio

# HTTP-only vhost first, then issue the cert
sudo certbot certonly --webroot -w /var/www/certbot \
  -d portfolio.myadbloc.duckdns.org
sudo cp deploy/nginx-portfolio.conf /etc/nginx/sites-available/portfolio.myadbloc.duckdns.org
sudo ln -s ... && sudo nginx -t && sudo systemctl reload nginx
```

The DuckDNS updater (`/home/ubuntu/duckdns/duck.sh`) already refreshes the base
`myadbloc` A record every five minutes; subdomains inherit it. To use a
different name, create the subdomain in the DuckDNS account and update
`PUBLIC_URL`, the Nginx `server_name` and the certificate.

### Operations

- Logs: `journalctl -u portfolio -f`
- Restart after code changes: `npm run build && sudo systemctl restart portfolio`
- Data backup: copy `data/db.json` and `data/leads.json`
- To reset the demo: `sudo systemctl stop portfolio && npm run seed && sudo systemctl start portfolio`
  (stop the service first — it keeps a copy of the JSON database in memory).
- Leads are stored and shown in **Studio → Client briefs**, not emailed. Wire
  `saveLead()` to Resend/Postmark if you want email notifications.
- Job runs (including the resume text used for matching/cover letters) are kept
  for seven days in `data/jobRuns.json`; application kits live for 30 days in
  `data/applications.json`. Both are mode 600 and served only with the Studio key.
- Scheduled alerts live in `data/jobAlerts.json` (mode 600) and their latest
  workbooks in `data/outbox/`. The scheduler checks every five minutes and runs
  any alert whose `nextRunAt` has passed. Alerts keep the resume text server-side;
  the API only exposes the email, schedule, counts and status.
- Seniority is a hard eligibility filter, not a score. It combines the job
  title with the years stated on the posting (Naukri cards include these) and
  the selected level. Junior hides architect/lead/senior and 8+ year roles;
  mid hides lead/staff/architect roles; auto derives the level from the resume.
- Location filtering is a hard eligibility filter before ranking, not a score.
  If the resume or preference is India, explicit US/UK/Europe-only roles are
  excluded. Worldwide-remote roles are controlled by the "Worldwide remote"
  toggle (on by default; turn it off for India-only).
- **Naukri** is fetched by the self-hosted scraper from
  `https://github.com/pcsuper50/Naukri-mcp-server` under `mcp/naukri`. It needs
  Python 3.14, Playwright Chromium and `xvfb-run`. Recreate the venv with:
  `uv venv mcp/naukri/.venv --python 3.14 && uv pip install --python
  mcp/naukri/.venv/bin/python playwright && mcp/naukri/.venv/bin/python -m
  playwright install chromium`.
- **LinkedIn / Indeed / Glassdoor / ZipRecruiter / Dice / Foundit / TimesJobs /
  Shine / Hirist / Instahyre / Cutshort / Wellfound** do not expose open
  job-search APIs. The UI provides direct search links for every one of them.
  Add a `JSEARCH_API_KEY` or `SERPAPI_KEY` to fetch those publishers through a
  licensed aggregator. JSearch is made by OpenWeb Ninja and is sold through
  RapidAPI; either key works:
  - RapidAPI: subscribe to JSearch Basic, then copy the `X-RapidAPI-Key` from the
    endpoint code snippet (a key containing `msh…jsn`).
  - OpenWeb Ninja: create a key at `app.openwebninja.com` (starts with `ak_`).
  The server picks the right endpoint automatically: `ak_` keys go to
  `api.openwebninja.com/jsearch/search-v2`, everything else to
  `jsearch.p.rapidapi.com/search-v2`. The LinkedIn MCP repo requires a signed-in browser
  session and is intentionally not enabled without one.
- Optional API providers: TheirStack (`THEIRSTACK_API_KEY`), Hirebase
  (`HIREBASE_API_KEY`), Mantiks (`MANTIKS_API_KEY`), Jooble (`JOOBLE_API_KEY`),
  Careerjet (`CAREERJET_AFFID`), JSearch, SerpAPI and Indeed via HasData
  (`HASDATA_API_KEY`). They are skipped automatically when keys are absent;
  direct portal links still work.
- TheirStack, Hirebase and Mantiks bill per job returned (or per company
  expanded), so each provider has a configurable limit and a 10-minute cache.
- Indeed is connected through HasData's hosted MCP endpoint
  (`https://mcp.hasdata.com/mcp?apis=indeed`), using
  `hasdata_indeed_listing_getJobListings`. It needs a HasData API key, not an
  Indeed developer account. The free tier is 100 calls/month (10 credits/call).
- Naukri scraping is the responsibility of the self-hosted repo; it can break if
  Naukri changes its markup or challenges the browser. Failures are isolated and
  the other sources still return.
- Always complete the final submission on the employer's site.

## Notes & limits

- PDF text extraction needs a text-based PDF. Scanned resumes must be OCR'd
  first; the studio returns a clear error otherwise.
- JSON storage is deliberate for portability at this scale. Move profiles to
  Postgres/S3 before multi-tenant production use.
- The studio is protected by a shared passphrase, not user accounts.
- LLM outputs are constrained and validated, but always review the generated
  site before sending it to a client.
