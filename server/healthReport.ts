import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { googleSerp } from "./hasdata.js";
import { callLazeeTool, hasLazeeConnection } from "./lazee.js";
import { hasMailTransport, sendMail } from "./mailer.js";
import { listApplications, listRuns } from "./jobStore.js";
import { listAllInterviews } from "./workspace.js";
import type { MailOutcome } from "./mailer.js";

const execFileAsync = promisify(execFile);
const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const STATE_FILE = path.join(DATA_DIR, "healthReport.json");
const CHECK_EVERY_MS = 60 * 60 * 1000;
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;
const PUBLIC_URL = (
  process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3002}`
).replace(/\/$/, "");
const REPORT_EMAIL =
  process.env.HEALTH_EMAIL || process.env.SMTP_USER || process.env.MAIL_TO || "";
const REPORT_DAY_RAW = Number(process.env.HEALTH_REPORT_DAY ?? 1); // 0 Sun … 6 Sat
const REPORT_DAY =
  Number.isInteger(REPORT_DAY_RAW) && REPORT_DAY_RAW >= 0 && REPORT_DAY_RAW <= 6
    ? REPORT_DAY_RAW
    : 1;
const REPORT_HOUR_RAW = Number(process.env.HEALTH_REPORT_HOUR ?? 9);
const REPORT_HOUR = Number.isFinite(REPORT_HOUR_RAW)
  ? Math.min(23, Math.max(0, Math.round(REPORT_HOUR_RAW)))
  : 9;
const REPORT_TIMEZONE = process.env.HEALTH_REPORT_TIMEZONE || "Asia/Kolkata";

type CheckStatus = "ok" | "fail" | "disabled";

export type HealthCheck = {
  name: string;
  status: CheckStatus;
  detail: string;
  latencyMs: number;
};

export type HealthSnapshot = {
  prepared: number;
  applied: number;
  offers: number;
  upcomingInterviews: number;
  latestSearchAt: string | null;
  newRolesLast7d: number;
};

export type HealthReport = {
  generatedAt: string;
  ok: boolean;
  checks: HealthCheck[];
  summary: { ok: number; failed: number; disabled: number };
  snapshot: HealthSnapshot;
};

type HealthState = {
  lastAttemptAt?: string;
  lastSentAt?: string;
  lastError?: string;
  lastReport?: HealthReport;
};

let running = false;

function cleanError(error: unknown): string {
  return String((error as Error)?.message || error || "Unknown error")
    .replace(/([?&](?:api_key|apikey|token|key)=)[^&\s]+/gi, "$1***")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer ***")
    .slice(0, 240);
}

async function readState(): Promise<HealthState> {
  try {
    return JSON.parse(await fs.readFile(STATE_FILE, "utf8")) as HealthState;
  } catch {
    return {};
  }
}

async function writeState(state: HealthState): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.rename(tmp, STATE_FILE);
}

async function check(
  name: string,
  fn: () => Promise<string | void>,
): Promise<HealthCheck> {
  const started = Date.now();
  try {
    const detail = await fn();
    return {
      name,
      status: "ok",
      detail: detail || "Working",
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      name,
      status: "fail",
      detail: cleanError(error),
      latencyMs: Date.now() - started,
    };
  }
}

function disabled(name: string, detail: string): HealthCheck {
  return { name, status: "disabled", detail, latencyMs: 0 };
}

function snippet(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 180);
}

async function fetchJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = 20_000,
): Promise<{ status: number; data: any; text: string }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    const detail = data?.message || data?.error || snippet(text);
    throw new Error(`${res.status}${detail ? ` · ${detail}` : ""}`);
  }
  return { status: res.status, data, text };
}

async function checkFreeBoard(
  name: string,
  url: string,
  validate: (data: any, text: string) => string | void,
): Promise<HealthCheck> {
  return check(name, async () => {
    const { data, text } = await fetchJson(url, {
      headers: { Accept: "application/json, text/plain, */*", "User-Agent": "PortfolioJobsHealth/1.0" },
    });
    return validate(data, text) || "Responding";
  });
}

async function checkNaukri(): Promise<HealthCheck> {
  if (process.env.NAUKRI_ENABLED === "false") {
    return disabled("Naukri", "NAUKRI_ENABLED=false");
  }
  return check("Naukri", async () => {
    const dir = path.resolve(process.env.NAUKRI_DIR || "mcp/naukri");
    const script = path.join(dir, "scraper.py");
    const python = path.join(dir, ".venv", "bin", "python");
    await fs.access(script);
    await fs.access(python);
    const { stdout } = await execFileAsync(
      "xvfb-run",
      [
        "-a",
        python,
        script,
        "--roles",
        "software engineer",
        "--locations",
        "India",
        "--days",
        "7",
        "--max-pages",
        "1",
        "--json",
      ],
      {
        cwd: dir,
        timeout: 150_000,
        maxBuffer: 20 * 1024 * 1024,
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
      },
    );
    const line = stdout
      .split("\n")
      .map((entry) => entry.trim())
      .reverse()
      .find((entry) => entry.startsWith("JSON|") || entry.startsWith("[") || entry.startsWith("{"));
    if (!line) throw new Error(`No JSON output · ${snippet(stdout.slice(-300))}`);
    const parsed = JSON.parse(line.startsWith("JSON|") ? line.slice(5) : line);
    const count = Array.isArray(parsed) ? parsed.length : 1;
    return `Scraper returned ${count} job${count === 1 ? "" : "s"}`;
  });
}

export async function runHealthChecks(): Promise<HealthReport> {
  const checks: HealthCheck[] = [];
  const freeBoards = await Promise.all([
    check("App", async () => {
      const { data } = await fetchJson(`http://127.0.0.1:${process.env.PORT || 3002}/api/health`, {}, 8_000);
      if (!data?.ok) throw new Error("Health endpoint returned not-ok");
      return `LLM ${data.llm ? "on" : "off"} · HasData ${data.hasdata ? "on" : "off"} · Lazee ${data.lazee ? "on" : "off"}`;
    }),
    checkFreeBoard("Remotive", "https://remotive.com/api/remote-jobs?limit=1", (data) => {
      if (!Array.isArray(data?.jobs)) throw new Error("Unexpected response shape");
      return `${data.jobs.length} job(s) returned`;
    }),
    checkFreeBoard("Arbeitnow", "https://www.arbeitnow.com/api/job-board-api", (data) => {
      if (!Array.isArray(data?.data)) throw new Error("Unexpected response shape");
      return `${data.data.length} job(s) returned`;
    }),
    checkFreeBoard("Himalayas", "https://himalayas.app/jobs/api?limit=1", (data) => {
      if (!Array.isArray(data?.jobs) && !Array.isArray(data?.data)) {
        throw new Error("Unexpected response shape");
      }
      return "Responding";
    }),
    checkFreeBoard("Remote OK", "https://remoteok.com/api", (data) => {
      if (!Array.isArray(data)) throw new Error("Unexpected response shape");
      return `${data.length} row(s) returned`;
    }),
    checkFreeBoard("Jobicy", "https://jobicy.com/api/v2/remote-jobs?count=1", (data) => {
      if (!Array.isArray(data?.jobs)) throw new Error("Unexpected response shape");
      return `${data.jobs.length} job(s) returned`;
    }),
    check("We Work Remotely", async () => {
      const res = await fetch("https://weworkremotely.com/categories/remote-programming-jobs.rss", {
        signal: AbortSignal.timeout(20_000),
        headers: { "User-Agent": "PortfolioJobsHealth/1.0" },
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} · ${snippet(text)}`);
      if (!/<rss|<feed/i.test(text)) throw new Error("Unexpected response shape");
      return "RSS feed responding";
    }),
    checkFreeBoard("Working Nomads", "https://www.workingnomads.com/api/exposed_jobs/", (data) => {
      if (!Array.isArray(data)) throw new Error("Unexpected response shape");
      return `${data.length} job(s) returned`;
    }),
  ]);
  checks.push(...freeBoards);

  const extra = await Promise.all([
    check("JobSpy MCP", async () => {
      if (process.env.JOBSPY_ENABLED === "false") {
        return Promise.reject(new Error("JOBSPY_ENABLED=false"));
      }
      const url = new URL(process.env.JOBSPY_MCP_URL || "http://127.0.0.1:9423/sse");
      url.pathname = "/health";
      url.search = "";
      const { data } = await fetchJson(url.toString(), {}, 8_000);
      if (data?.status !== "ok") throw new Error("Health endpoint returned not-ok");
      return "MCP service healthy";
    }),
    check("Lazee MCP", async () => {
      if (process.env.LAZEE_ENABLED === "false") throw new Error("LAZEE_ENABLED=false");
      if (!hasLazeeConnection()) throw new Error("Not connected · open /api/lazee/connect");
      const data = (await callLazeeTool("get_job_stats", {})) as any;
      const total = data?.data?.total_jobs ?? data?.total_jobs;
      return total ? `${total} jobs indexed` : "MCP responding";
    }),
    check("HasData", async () => {
      if (!process.env.HASDATA_API_KEY) throw new Error("HASDATA_API_KEY not configured");
      const data = (await googleSerp({
        q: "site:linkedin.com/jobs software engineer India",
        gl: "in",
        num: 3,
      })) as any;
      const count =
        data?.organicResults?.length ??
        data?.organic_results?.length ??
        data?.organic?.length ??
        data?.data?.organic?.length;
      if (!count) throw new Error("No SERP results returned");
      return `${count} SERP result(s)`;
    }),
    check("JSearch", async () => {
      const key = process.env.JSEARCH_API_KEY;
      if (!key) throw new Error("JSEARCH_API_KEY not configured");
      const direct = /^ak_/.test(key);
      const url = direct
        ? "https://api.openwebninja.com/jsearch/search-v2?query=software%20engineer&page=1&num_pages=1&date_posted=week"
        : "https://jsearch.p.rapidapi.com/search-v2?query=software%20engineer&page=1&num_pages=1&date_posted=week";
      const headers: Record<string, string> = direct
        ? { "x-api-key": key, Accept: "application/json" }
        : {
            "X-RapidAPI-Key": key,
            "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
            Accept: "application/json",
          };
      const { data } = await fetchJson(url, { headers }, 25_000);
      const rows = Array.isArray(data?.data)
        ? data.data
        : data?.data?.jobs || data?.jobs || [];
      if (!Array.isArray(rows)) throw new Error("Unexpected response shape");
      return `${rows.length} job(s) returned`;
    }),
    check("SerpAPI", async () => {
      const key = process.env.SERPAPI_KEY;
      if (!key) throw new Error("SERPAPI_KEY not configured");
      const url = `https://serpapi.com/search.json?engine=google_jobs&q=software%20engineer&location=India&gl=in&hl=en&api_key=${encodeURIComponent(key)}`;
      const { data } = await fetchJson(url, {}, 25_000);
      if (!Array.isArray(data?.jobs_results)) throw new Error("Unexpected response shape");
      return `${data.jobs_results.length} job(s) returned`;
    }),
    check("TheirStack", async () => {
      if (process.env.THEIRSTACK_ENABLED === "false") throw new Error("THEIRSTACK_ENABLED=false");
      const key = process.env.THEIRSTACK_API_KEY;
      if (!key) throw new Error("THEIRSTACK_API_KEY not configured");
      const { data } = await fetchJson(
        "https://api.theirstack.com/v1/jobs/search",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            job_title_or: ["software engineer"],
            posted_at_max_age_days: 7,
            limit: 1,
            page: 0,
          }),
        },
        30_000,
      );
      if (!Array.isArray(data?.data)) throw new Error("Unexpected response shape");
      return `${data.data.length} job(s) returned`;
    }),
    check("Hirebase", async () => {
      const key = process.env.HIREBASE_API_KEY;
      if (!key) throw new Error("HIREBASE_API_KEY not configured");
      const { data } = await fetchJson(
        "https://api.hirebase.org/v2/jobs/search",
        {
          method: "POST",
          headers: {
            "x-api-key": key,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            job_titles: ["software engineer"],
            days_ago: 7,
            limit: 1,
            page: 1,
            sort_by: "date_posted",
            sort_order: "desc",
          }),
        },
        30_000,
      );
      if (!Array.isArray(data?.jobs)) throw new Error("Unexpected response shape");
      return `${data.jobs.length} job(s) returned`;
    }),
    check("Careerjet", async () => {
      const affid = process.env.CAREERJET_AFFID;
      if (!affid) throw new Error("CAREERJET_AFFID not configured");
      const locale = process.env.CAREERJET_LOCALE || "en_IN";
      const userIp = process.env.CAREERJET_USER_IP || "127.0.0.1";
      const url = `https://public.api.careerjet.net/search?locale_code=${encodeURIComponent(locale)}&keywords=software%20engineer&location=India&affid=${encodeURIComponent(affid)}&user_ip=${encodeURIComponent(userIp)}&url=${encodeURIComponent(PUBLIC_URL)}&format=json`;
      const { data } = await fetchJson(url, {}, 25_000);
      if (!Array.isArray(data?.jobs)) throw new Error("Unexpected response shape");
      return `${data.jobs.length} job(s) returned`;
    }),
    check("OpenRouter", async () => {
      const key = process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY;
      if (!key) throw new Error("OPENROUTER_API_KEY not configured");
      const base = (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");
      const { data } = await fetchJson(
        `${base}/chat/completions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "HTTP-Referer": PUBLIC_URL,
            "X-Title": "Portfolio Studio Health",
          },
          body: JSON.stringify({
            model: process.env.LLM_MODEL || "openai/gpt-4o-mini",
            messages: [{ role: "user", content: "Reply OK" }],
            max_tokens: 2,
          }),
        },
        45_000,
      );
      if (!Array.isArray(data?.choices) || !data.choices.length) {
        throw new Error("No completion returned");
      }
      return "Model responded";
    }),
    check("Email transport", async () => {
      if (!hasMailTransport()) throw new Error("SMTP/Resend not configured");
      return "Configured";
    }),
  ]);
  checks.push(...extra);

  // Provider checks that are intentionally disabled should read as disabled,
  // not as failures.
  for (const entry of checks) {
    if (entry.status === "fail" && /ENABLED=false|not configured|Not connected/i.test(entry.detail)) {
      entry.status = "disabled";
    }
  }
  checks.push(await checkNaukri());

  const [applications, interviews, runs] = await Promise.all([
    listApplications(),
    listAllInterviews(),
    listRuns(),
  ]);
  const now = Date.now();
  const weekAgo = now - 7 * 86_400_000;
  const latestSearch = runs[0] || null;
  const snapshot: HealthSnapshot = {
    prepared: applications.filter((app) => app.status === "prepared").length,
    applied: applications.filter((app) => app.status === "applied").length,
    offers: applications.filter((app) => app.status === "offer").length,
    upcomingInterviews: interviews.filter(
      (item) => !item.done && new Date(item.scheduledAt).getTime() >= now,
    ).length,
    latestSearchAt: latestSearch?.createdAt || null,
    newRolesLast7d: (latestSearch?.jobs || []).filter(
      (job) => job.postedAt && new Date(job.postedAt).getTime() >= weekAgo,
    ).length,
  };

  const summary = {
    ok: checks.filter((entry) => entry.status === "ok").length,
    failed: checks.filter((entry) => entry.status === "fail").length,
    disabled: checks.filter((entry) => entry.status === "disabled").length,
  };
  return {
    generatedAt: new Date().toISOString(),
    ok: summary.failed === 0,
    checks,
    summary,
    snapshot,
  };
}

function reportText(report: HealthReport): string {
  const icon = (status: CheckStatus) =>
    status === "ok" ? "OK" : status === "fail" ? "FAIL" : "OFF";
  const lines = [
    "Portfolio Jobs — weekly API health",
    `Site: ${PUBLIC_URL}`,
    `Checked: ${new Date(report.generatedAt).toLocaleString("en-IN", {
      timeZone: REPORT_TIMEZONE,
      dateStyle: "medium",
      timeStyle: "short",
    })} (${REPORT_TIMEZONE})`,
    "",
    `${report.summary.ok} working · ${report.summary.failed} failing · ${report.summary.disabled} disabled`,
    "",
    "Job search snapshot",
    `Prepared: ${report.snapshot.prepared} · Applied: ${report.snapshot.applied} · Offers: ${report.snapshot.offers}`,
    `Upcoming interviews: ${report.snapshot.upcomingInterviews}`,
    `Latest search: ${
      report.snapshot.latestSearchAt
        ? new Date(report.snapshot.latestSearchAt).toLocaleString("en-IN", {
            timeZone: REPORT_TIMEZONE,
            dateStyle: "medium",
            timeStyle: "short",
          })
        : "no search yet"
    } · New roles in last 7 days: ${report.snapshot.newRolesLast7d}`,
    "",
    ...report.checks.map(
      (entry) =>
        `[${icon(entry.status)}] ${entry.name} — ${entry.detail}${entry.latencyMs ? ` (${entry.latencyMs} ms)` : ""}`,
    ),
    "",
    "Disabled means the provider is intentionally off or has no key configured; it is not counted as a failure.",
    "This report is generated automatically once a week.",
  ];
  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function reportHtml(report: HealthReport): string {
  const color = (status: CheckStatus) =>
    status === "ok" ? "#2f7d32" : status === "fail" ? "#b42318" : "#8a6d3b";
  const label = (status: CheckStatus) =>
    status === "ok" ? "Working" : status === "fail" ? "Failing" : "Disabled";
  return `<!doctype html><html><body style="margin:0;background:#f6f4ef;color:#171512;font:14px/1.55 Arial,sans-serif">
  <div style="max-width:720px;margin:0 auto;padding:28px 18px">
    <div style="background:#fff;border:1px solid #ded8cc;border-radius:14px;padding:24px">
      <p style="margin:0 0 6px;color:#8a5220;font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase">Weekly health report</p>
      <h1 style="margin:0 0 6px;font-size:26px">Portfolio Jobs API health</h1>
      <p style="margin:0 0 18px;color:#6b6457">${report.summary.ok} working · ${report.summary.failed} failing · ${report.summary.disabled} disabled</p>
      <div style="margin:0 0 18px;padding:12px 14px;border:1px solid #e4dccd;border-radius:10px;background:#fbf7ef;color:#5b554b;font-size:12px;line-height:1.7">
        <strong style="color:#171512">Job search snapshot</strong><br>
        Prepared <strong>${report.snapshot.prepared}</strong> · Applied <strong>${report.snapshot.applied}</strong> · Offers <strong>${report.snapshot.offers}</strong> · Upcoming interviews <strong>${report.snapshot.upcomingInterviews}</strong><br>
        New roles in last 7 days: <strong>${report.snapshot.newRolesLast7d}</strong> · Latest search: ${
          report.snapshot.latestSearchAt
            ? new Date(report.snapshot.latestSearchAt).toLocaleString("en-IN", {
                timeZone: REPORT_TIMEZONE,
                dateStyle: "medium",
                timeStyle: "short",
              })
            : "no search yet"
        }
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr><th align="left" style="padding:8px 6px;border-bottom:1px solid #ded8cc">Provider</th><th align="left" style="padding:8px 6px;border-bottom:1px solid #ded8cc">Status</th><th align="left" style="padding:8px 6px;border-bottom:1px solid #ded8cc">Detail</th></tr></thead>
        <tbody>
        ${report.checks
          .map(
            (entry) => `<tr>
              <td style="padding:8px 6px;border-bottom:1px solid #efebe2;font-weight:700">${escapeHtml(entry.name)}</td>
              <td style="padding:8px 6px;border-bottom:1px solid #efebe2;color:${color(entry.status)};font-weight:700">${label(entry.status)}</td>
              <td style="padding:8px 6px;border-bottom:1px solid #efebe2;color:#5b554b">${escapeHtml(entry.detail)}${
                entry.latencyMs ? ` <span style="color:#9a9384">(${entry.latencyMs} ms)</span>` : ""
              }</td>
            </tr>`,
          )
          .join("")}
        </tbody>
      </table>
      <p style="margin:18px 0 0;color:#8f887c;font-size:11px">Checked ${new Date(report.generatedAt).toLocaleString("en-IN", {
        timeZone: REPORT_TIMEZONE,
        dateStyle: "medium",
        timeStyle: "short",
      })} (${REPORT_TIMEZONE}). Disabled providers are intentionally off or missing a key.</p>
    </div>
  </div></body></html>`;
}

export async function sendHealthReport(options: { force?: boolean } = {}): Promise<{
  report: HealthReport;
  mail: MailOutcome | null;
}> {
  if (!REPORT_EMAIL) throw new Error("HEALTH_EMAIL / SMTP_USER is not configured.");
  if (!hasMailTransport()) throw new Error("SMTP/Resend is not configured.");
  const report = await runHealthChecks();
  const subject = `Portfolio Jobs API health — ${
    report.summary.failed ? `${report.summary.failed} failing` : "all checks passing"
  }`;
  const mail = await sendMail({
    to: REPORT_EMAIL,
    subject,
    text: reportText(report),
    html: reportHtml(report),
  });
  const state = await readState();
  state.lastAttemptAt = new Date().toISOString();
  state.lastReport = report;
  if (mail.status === "sent") {
    state.lastSentAt = state.lastAttemptAt;
    delete state.lastError;
  } else {
    state.lastError = mail.error || "Email delivery failed";
  }
  await writeState(state);
  console.log(
    `[health] report ${report.ok ? "passed" : "has failures"} · mail ${mail.status}${
      mail.error ? ` · ${mail.error}` : ""
    }`,
  );
  return { report, mail };
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const weekday: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    day: weekday[pick("weekday")] ?? -1,
    hour: Number(pick("hour")) % 24,
    key: `${pick("year")}-${pick("month")}-${pick("day")}`,
  };
}

async function tick(): Promise<void> {
  if (running) return;
  const state = await readState();
  const now = new Date();
  const local = localParts(now, REPORT_TIMEZONE);
  const sentToday = state.lastSentAt
    ? localParts(new Date(state.lastSentAt), REPORT_TIMEZONE).key === local.key
    : false;
  const attemptedRecently = state.lastAttemptAt
    ? now.getTime() - new Date(state.lastAttemptAt).getTime() < RETRY_AFTER_MS
    : false;

  if (local.day !== REPORT_DAY || local.hour < REPORT_HOUR || sentToday || attemptedRecently) {
    return;
  }

  running = true;
  try {
    await sendHealthReport();
  } catch (error) {
    const next = await readState();
    next.lastAttemptAt = new Date().toISOString();
    next.lastError = cleanError(error);
    await writeState(next);
    console.error("[health] weekly report failed:", cleanError(error));
  } finally {
    running = false;
  }
}

export function startHealthReportScheduler(): void {
  if (!REPORT_EMAIL || !hasMailTransport()) {
    console.log("[health] weekly report skipped (no HEALTH_EMAIL / mail transport)");
    return;
  }
  console.log(
    `[health] weekly report scheduled day=${REPORT_DAY} hour=${REPORT_HOUR} ${REPORT_TIMEZONE} → ${REPORT_EMAIL}`,
  );
  setTimeout(() => void tick(), 60_000);
  setInterval(() => void tick(), CHECK_EVERY_MS);
}

export async function healthReportStatus(): Promise<HealthState & { email: string }> {
  return { ...(await readState()), email: REPORT_EMAIL };
}
