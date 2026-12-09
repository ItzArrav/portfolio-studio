import fs from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";
import ExcelJS from "exceljs";
import nodemailer from "nodemailer";
import { PUBLIC_URL, searchJobs } from "./jobs.js";
import { primaryUsername } from "./auth.js";
import { registerSheetLinks } from "./applyClicks.js";
import type {
  JobAlert,
  JobAlertRunResult,
  JobAlertStatus,
  JobPreferences,
  JobProfile,
  MatchedJob,
} from "../src/shared/jobs.js";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const ALERTS_FILE = path.join(DATA_DIR, "jobAlerts.json");
const OUTBOX_DIR = path.join(DATA_DIR, "outbox");
const MAX_ALERTS = 5;
const SEEN_CAP = 1500;
const CHECK_EVERY_MS = 5 * 60 * 1000;

/* Digests are held until the evening window. Default: 6–9pm India time. */
const ALERT_TIMEZONE = process.env.ALERT_TIMEZONE || "Asia/Kolkata";
const WINDOW_START = (() => {
  const n = Number(process.env.ALERT_WINDOW_START || 18);
  return Number.isFinite(n) ? Math.min(23, Math.max(0, Math.round(n))) : 18;
})();
const WINDOW_END = (() => {
  const n = Number(process.env.ALERT_WINDOW_END || 21);
  const value = Number.isFinite(n) ? Math.min(24, Math.max(1, Math.round(n))) : 21;
  return value > WINDOW_START ? value : Math.min(24, WINDOW_START + 1);
})();

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour") % 24,
    minute: pick("minute"),
    second: pick("second"),
  };
}

function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let stamp = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = localParts(new Date(stamp), timeZone);
    const actual = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    stamp += target - actual;
  }
  return new Date(stamp);
}

function inSendWindow(date: Date): boolean {
  const { hour, minute } = localParts(date, ALERT_TIMEZONE);
  const clock = hour + minute / 60;
  return clock >= WINDOW_START && clock < WINDOW_END;
}

/** Move a due time to the next allowed evening window. */
function nextWindow(date: Date): Date {
  if (inSendWindow(date)) return date;
  const { year, month, day, hour, minute } = localParts(date, ALERT_TIMEZONE);
  const clock = hour + minute / 60;
  const addDay = clock >= WINDOW_END ? 1 : 0;
  return zonedToUtc(year, month, day + addDay, WINDOW_START, 0, ALERT_TIMEZONE);
}

function scheduleNext(hours: number, from = new Date()): string {
  const due = new Date(from.getTime() + hours * 3_600_000);
  return nextWindow(due).toISOString();
}

export type StoredJobAlert = JobAlert & {
  owner?: string;
  resumeText: string;
  seenUrls: string[];
  lastSheetFile?: string;
};

let chain: Promise<void> = Promise.resolve();
const running = new Set<string>();
let timer: NodeJS.Timeout | null = null;

/* ----------------------------- storage ----------------------------- */

async function readAlerts(): Promise<StoredJobAlert[]> {
  try {
    const raw = await fs.readFile(ALERTS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAlerts(alerts: StoredJobAlert[]): Promise<void> {
  const payload = JSON.stringify(alerts);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${ALERTS_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, ALERTS_FILE);
  });
  await chain;
}

function projection(alert: StoredJobAlert): JobAlert {
  const {
    resumeText: _resumeText,
    seenUrls: _seenUrls,
    lastSheetFile: _sheet,
    owner: _owner,
    ...rest
  } = alert;
  return {
    ...rest,
    sendWindowStart: alert.sendWindowStart ?? WINDOW_START,
    sendWindowEnd: alert.sendWindowEnd ?? WINDOW_END,
    timezone: alert.timezone || ALERT_TIMEZONE,
    hasSheet: Boolean(alert.lastSheetFile),
  };
}

function intervalHours(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 6;
  return Math.min(24, Math.max(1, Math.round(n)));
}

function matchFloor(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 60;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function resultLimit(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 25;
  return Math.min(50, Math.max(5, Math.round(n)));
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function emailFromResume(text: string): string {
  return text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] || "";
}

/* ----------------------------- CRUD -------------------------------- */

function alertOwner(alert: StoredJobAlert): string {
  return alert.owner || primaryUsername();
}

export async function listJobAlerts(owner: string): Promise<JobAlert[]> {
  return (await readAlerts())
    .filter((alert) => alertOwner(alert) === owner)
    .map(projection);
}

export async function getStoredJobAlert(
  id: string,
  owner?: string,
): Promise<StoredJobAlert | undefined> {
  const alert = (await readAlerts()).find((entry) => entry.id === id);
  if (!alert) return undefined;
  return !owner || alertOwner(alert) === owner ? alert : undefined;
}

export async function getJobAlert(
  id: string,
  owner?: string,
): Promise<JobAlert | undefined> {
  const alert = await getStoredJobAlert(id, owner);
  return alert ? projection(alert) : undefined;
}

export async function createJobAlert(input: {
  email?: string;
  resumeText: string;
  profile: JobProfile;
  preferences: JobPreferences;
  intervalHours?: number;
  minMatch?: number;
  limit?: number;
  owner: string;
}): Promise<JobAlert> {
  const alerts = await readAlerts();
  const mine = alerts.filter((alert) => alertOwner(alert) === input.owner);
  if (mine.length >= MAX_ALERTS) {
    throw new Error(`You can have at most ${MAX_ALERTS} active job alerts. Delete one first.`);
  }

  const email = String(input.email || emailFromResume(input.resumeText)).trim();
  if (!validEmail(email)) {
    throw new Error("Add a valid email address (or include one in the resume).");
  }

  const hours = intervalHours(input.intervalHours);
  const now = new Date();
  const alert: StoredJobAlert = {
    id: nanoid(14),
    owner: input.owner,
    email,
    candidateName: input.profile.name || "Candidate",
    intervalHours: hours,
    minMatch: matchFloor(input.minMatch),
    limit: resultLimit(input.limit),
    active: true,
    sendWindowStart: WINDOW_START,
    sendWindowEnd: WINDOW_END,
    timezone: ALERT_TIMEZONE,
    createdAt: now.toISOString(),
    // First digest goes in the next evening window; later runs use the interval.
    nextRunAt: nextWindow(now).toISOString(),
    totalRuns: 0,
    sentCount: 0,
    lastNew: 0,
    hasSheet: false,
    preferences: input.preferences,
    profile: input.profile,
    resumeText: input.resumeText,
    seenUrls: [],
  };

  alerts.unshift(alert);
  await writeAlerts(alerts);
  return projection(alert);
}

export async function updateJobAlert(
  id: string,
  patch: { active?: boolean; intervalHours?: number; minMatch?: number; limit?: number },
  owner: string,
): Promise<JobAlert | undefined> {
  const alerts = await readAlerts();
  const alert = alerts.find(
    (entry) => entry.id === id && alertOwner(entry) === owner,
  );
  if (!alert) return undefined;

  if (typeof patch.active === "boolean") alert.active = patch.active;
  if (typeof patch.intervalHours !== "undefined") {
    alert.intervalHours = intervalHours(patch.intervalHours);
  }
  if (typeof patch.minMatch !== "undefined") alert.minMatch = matchFloor(patch.minMatch);
  if (typeof patch.limit !== "undefined") alert.limit = resultLimit(patch.limit);
  if (alert.active) {
    alert.nextRunAt =
      patch.active === true
        ? nextWindow(new Date()).toISOString()
        : scheduleNext(alert.intervalHours);
  }

  await writeAlerts(alerts);
  return projection(alert);
}

export async function deleteJobAlert(id: string, owner: string): Promise<boolean> {
  const alerts = await readAlerts();
  const next = alerts.filter(
    (alert) => alert.id !== id || alertOwner(alert) !== owner,
  );
  if (next.length === alerts.length) return false;
  await writeAlerts(next);
  return true;
}

export async function getJobAlertSheet(
  id: string,
  owner: string,
): Promise<{ file: string; name: string } | null> {
  const alert = await getStoredJobAlert(id, owner);
  if (!alert?.lastSheetFile) return null;
  try {
    await fs.access(alert.lastSheetFile);
    return {
      file: alert.lastSheetFile,
      name: `${alert.candidateName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-job-matches.xlsx`,
    };
  } catch {
    return null;
  }
}

/* --------------------------- excel sheet --------------------------- */

function postedLabel(value: string | null): string {
  if (!value) return "";
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days} days ago`;
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export async function buildWorkbook(
  alert: StoredJobAlert,
  jobs: MatchedJob[],
  tokensInput?: string[],
): Promise<{ buffer: Buffer; file: string; tokens: string[] }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Portfolio Studio";
  workbook.created = new Date();
  workbook.subject = `Job matches for ${alert.candidateName}`;

  const sheet = workbook.addWorksheet("Job matches", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "#", key: "rank", width: 5 },
    { header: "Match", key: "match", width: 8 },
    { header: "Job title", key: "title", width: 42 },
    { header: "Company", key: "company", width: 28 },
    { header: "Location", key: "location", width: 24 },
    { header: "Salary", key: "salary", width: 18 },
    { header: "Source", key: "source", width: 16 },
    { header: "Posted", key: "posted", width: 12 },
    { header: "Experience", key: "experience", width: 14 },
    { header: "Skills matched", key: "matched", width: 34 },
    { header: "Gaps", key: "gaps", width: 28 },
    { header: "Apply link", key: "url", width: 46 },
  ];

  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1F2937" },
  };
  sheet.getRow(1).alignment = { vertical: "middle" };
  sheet.getRow(1).height = 22;

  // Route Apply links through our click tracker so Analytics can show which
  // roles were opened from the Excel digest or the email.
  const trackingTokens =
    tokensInput ?? (await registerSheetLinks(alertOwner(alert), alert.id, jobs));

  jobs.forEach((job, index) => {
    const row = sheet.addRow({
      rank: index + 1,
      match: job.match / 100,
      title: job.title,
      company: job.company,
      location: job.location,
      salary: job.salary,
      source: job.sourceLabel,
      posted: postedLabel(job.postedAt),
      experience: job.experience || "",
      matched: job.matchedSkills.slice(0, 8).join(", "),
      gaps: job.missing.slice(0, 6).join(", "),
      url: job.url,
    });
    row.getCell("match").numFmt = "0%";
    row.getCell("match").font = {
      bold: true,
      color: { argb: job.match >= 80 ? "FF166534" : job.match >= 65 ? "FF92400E" : "FF6B7280" },
    };
    const token = trackingTokens[index];
    const link = token
      ? `${PUBLIC_URL}/api/track/apply/${token}`
      : job.url;
    row.getCell("title").value = { text: job.title, hyperlink: link };
    row.getCell("title").font = { color: { argb: "FF1D4ED8" }, underline: true };
    row.getCell("url").value = {
      text: token ? "Apply on employer site" : job.url,
      hyperlink: link,
    };
    row.getCell("url").font = { color: { argb: "FF1D4ED8" }, underline: true };
    row.height = 20;
  });

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columns.length },
  };

  const info = workbook.addWorksheet("About this sheet");
  info.columns = [
    { header: "Field", key: "field", width: 24 },
    { header: "Value", key: "value", width: 80 },
  ];
  info.addRows([
    { field: "Candidate", value: alert.candidateName },
    { field: "Email", value: alert.email },
    { field: "Prepared", value: new Date().toLocaleString() },
    { field: "Minimum match", value: `${alert.minMatch}%` },
    { field: "Matches in this sheet", value: jobs.length },
    {
      field: "How to apply",
      value: "Open the Apply link on each row, or click the job title. Always submit on the employer's site.",
    },
    {
      field: "Note",
      value: "Only roles above the match floor that have not been emailed to you before are included.",
    },
  ]);
  info.getRow(1).font = { bold: true };
  info.getColumn(1).font = { bold: true };

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await fs.mkdir(OUTBOX_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(OUTBOX_DIR, `alert-${alert.id}.xlsx`);
  await fs.writeFile(file, buffer, { mode: 0o600 });
  return { buffer, file, tokens: trackingTokens };
}

/* ----------------------------- email ------------------------------- */

function hourLabel(hour: number): string {
  const value = hour % 24;
  return `${value % 12 || 12}${value >= 12 ? "pm" : "am"}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function trackedUrl(job: MatchedJob, token?: string): string {
  return token ? `${PUBLIC_URL}/api/track/apply/${token}` : job.url;
}

export function digestHtml(
  alert: StoredJobAlert,
  jobs: MatchedJob[],
  tokens: string[] = [],
): string {
  const date = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const jobRows = jobs
    .slice(0, 10)
    .map(
      (job, index) => `<div class="job">
        <span class="match">${job.match}% match</span>
        <div><a class="title" href="${escapeHtml(trackedUrl(job, tokens[index]))}">${escapeHtml(job.title)}</a></div>
        <div class="meta">${escapeHtml(job.company)}${job.location ? ` &middot; ${escapeHtml(job.location)}` : ""}${job.sourceLabel ? ` &middot; ${escapeHtml(job.sourceLabel)}` : ""}</div>
      </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${jobs.length} new job matches</title>
  <style>
    body{margin:0;padding:0;background:#f4f2ed;color:#1b1a17;-webkit-text-size-adjust:100%}
    .wrap{width:100%;max-width:600px;margin:0 auto;padding:28px 16px}
    .card{background:#fff;border:1px solid #e5e0d6;border-radius:12px;padding:26px 24px}
    .kicker{font-size:12px;color:#7a746a;margin:0 0 6px}
    h1{font-size:20px;line-height:1.3;margin:0 0 4px;font-weight:700;letter-spacing:-.01em}
    .sub{font-size:13px;line-height:1.55;color:#6b665d;margin:0 0 18px}
    .job{padding:14px 0;border-top:1px solid #eee9e1}
    .job:first-of-type{border-top:0;padding-top:0}
    .match{display:inline-block;font-size:11px;font-weight:700;color:#166534;background:#eef7f0;border-radius:4px;padding:2px 6px;margin-bottom:6px}
    .title{font-size:15px;font-weight:600;color:#181713;text-decoration:none;line-height:1.35}
    .meta{font-size:12px;line-height:1.5;color:#6b665d;margin-top:3px}
    .foot{font-size:11px;line-height:1.6;color:#8a8378;text-align:center;padding-top:18px}
    .foot a{color:#8a8378}
    @media (max-width:480px){
      .wrap{padding:14px 10px}
      .card{padding:18px 14px;border-radius:10px}
      h1{font-size:18px}
      .title{font-size:14px}
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <p class="kicker">${date}</p>
      <h1>${jobs.length} new role${jobs.length === 1 ? "" : "s"} for ${escapeHtml(alert.candidateName)}</h1>
      <p class="sub">Ranked by match against your r&eacute;sum&eacute;. Best matches are at the top; the full list with every apply link is in the attached Excel sheet.</p>
      ${jobRows}
      <p class="foot">
        Sent every ${alert.intervalHours} hour${alert.intervalHours === 1 ? "" : "s"} between ${hourLabel(WINDOW_START)} and ${hourLabel(WINDOW_END)} ${ALERT_TIMEZONE === "Asia/Kolkata" ? "IST" : ALERT_TIMEZONE}.<br>
        <a href="${PUBLIC_URL}/studio">Manage or stop this alert</a>
      </p>
    </div>
  </div>
</body>
</html>`;
}

function digestText(
  alert: StoredJobAlert,
  jobs: MatchedJob[],
  tokens: string[] = [],
): string {
  const lines = [
    `${jobs.length} new role${jobs.length === 1 ? "" : "s"} for ${alert.candidateName}`,
    "",
  ];
  jobs.slice(0, 10).forEach((job, index) => {
    lines.push(`${index + 1}. ${job.match}% — ${job.title}`);
    lines.push(`   ${job.company}${job.location ? ` · ${job.location}` : ""}`);
    lines.push(`   ${trackedUrl(job, tokens[index])}`);
    lines.push("");
  });
  lines.push(
    "The full list with every apply link is in the attached Excel sheet.",
    `Manage or stop this alert: ${PUBLIC_URL}/studio`,
  );
  return lines.join("\n");
}

type SendOutcome = { status: JobAlertStatus; error?: string };

async function sendDigest(
  alert: StoredJobAlert,
  jobs: MatchedJob[],
  sheet: { buffer: Buffer; name: string; tokens?: string[] },
): Promise<SendOutcome> {
  const firstName = alert.candidateName.split(/\s+/)[0] || "you";
  const subject = `${jobs.length} new role${jobs.length === 1 ? "" : "s"} for ${firstName} — ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  const html = digestHtml(alert, jobs, sheet.tokens || []);
  const text = digestText(alert, jobs, sheet.tokens || []);

  const resendKey = process.env.RESEND_API_KEY || "";
  if (resendKey) {
    try {
      const from = process.env.MAIL_FROM || "Portfolio Studio <onboarding@resend.dev>";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [alert.email],
          subject,
          html,
          text,
          attachments: [
            {
              filename: sheet.name,
              content: sheet.buffer.toString("base64"),
            },
          ],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Resend ${res.status}: ${body.slice(0, 300)}`);
      }
      return { status: "sent" };
    } catch (err) {
      console.warn("[job-alerts] Resend failed:", (err as Error).message);
      return { status: "failed", error: (err as Error).message };
    }
  }

  const host = process.env.SMTP_HOST || "";
  const user = process.env.SMTP_USER || "";
  const pass = process.env.SMTP_PASS || "";
  if (host && user && pass) {
    try {
      const transporter = nodemailer.createTransport({
        host,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT || 587) === 465,
        auth: { user, pass },
      });
      await transporter.sendMail({
        from: process.env.MAIL_FROM || process.env.SMTP_FROM || user,
        to: alert.email,
        subject,
        html,
        text,
        attachments: [
          {
            filename: sheet.name,
            content: sheet.buffer,
            contentType:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
        ],
      });
      return { status: "sent" };
    } catch (err) {
      console.warn("[job-alerts] SMTP failed:", (err as Error).message);
      return { status: "failed", error: (err as Error).message };
    }
  }

  console.warn(
    "[job-alerts] No email transport configured. Sheet saved to data/outbox. Set SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY.",
  );
  return {
    status: "saved",
    error: "Email is not configured yet. The Excel sheet was saved and can be downloaded from the Studio.",
  };
}

/* ------------------------------ runs ------------------------------- */

async function executeAlert(alert: StoredJobAlert): Promise<JobAlertRunResult> {
  const result = await searchJobs(alert.resumeText, alert.preferences);
  const seen = new Set(alert.seenUrls);
  const eligible = result.jobs
    .filter((job) => job.match >= alert.minMatch)
    .sort((a, b) => b.match - a.match);
  const fresh = eligible.filter((job) => !seen.has(job.url)).slice(0, alert.limit);

  alert.totalRuns += 1;
  alert.lastRunAt = new Date().toISOString();
  alert.nextRunAt = scheduleNext(alert.intervalHours);

  if (!fresh.length) {
    alert.lastStatus = "empty";
    alert.lastNew = 0;
    alert.lastError = undefined;
    await saveStoredAlert(alert);
    return {
      alert: projection(alert),
      newJobs: 0,
      totalMatches: eligible.length,
      message: "No new roles above the match floor this time.",
    };
  }

  // One token per job, shared by the Excel sheet and the email links.
  const tokens = await registerSheetLinks(alertOwner(alert), alert.id, fresh);
  const sheet = await buildWorkbook(alert, fresh, tokens);
  const outcome = await sendDigest(alert, fresh, {
    buffer: sheet.buffer,
    name: `${alert.candidateName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-job-matches-${new Date()
      .toISOString()
      .slice(0, 10)}.xlsx`,
    tokens,
  });

  alert.lastSheetFile = sheet.file;
  alert.hasSheet = true;
  alert.lastStatus = outcome.status;
  alert.lastError = outcome.error;
  alert.lastNew = fresh.length;

  if (outcome.status === "sent") {
    const urls = fresh.map((job) => job.url);
    alert.seenUrls = [...new Set([...alert.seenUrls, ...urls])].slice(-SEEN_CAP);
    alert.sentCount += fresh.length;
  }

  await saveStoredAlert(alert);

  const message =
    outcome.status === "sent"
      ? `Emailed ${fresh.length} new role${fresh.length === 1 ? "" : "s"} to ${alert.email}.`
      : outcome.status === "saved"
        ? `Prepared ${fresh.length} role${fresh.length === 1 ? "" : "s"}; email is not configured, so the sheet is saved for download.`
        : `Prepared ${fresh.length} role${fresh.length === 1 ? "" : "s"}, but sending failed: ${outcome.error || "unknown error"}.`;

  return {
    alert: projection(alert),
    newJobs: fresh.length,
    totalMatches: eligible.length,
    message,
  };
}

async function saveStoredAlert(alert: StoredJobAlert): Promise<void> {
  const alerts = await readAlerts();
  const index = alerts.findIndex((entry) => entry.id === alert.id);
  if (index >= 0) alerts[index] = alert;
  else alerts.unshift(alert);
  await writeAlerts(alerts.slice(0, MAX_ALERTS));
}

export async function runJobAlert(
  id: string,
  owner: string,
): Promise<JobAlertRunResult> {
  if (running.has(id)) throw new Error("This alert is already running.");
  const alert = await getStoredJobAlert(id, owner);
  if (!alert) throw new Error("Job alert not found.");
  running.add(id);
  try {
    return await executeAlert(alert);
  } finally {
    running.delete(id);
  }
}

/* --------------------------- scheduler ----------------------------- */

async function checkDueAlerts(): Promise<void> {
  const alerts = await readAlerts();
  const nowDate = new Date();
  const now = nowDate.getTime();

  // Hold anything that came due outside the evening delivery window.
  if (!inSendWindow(nowDate)) {
    const moved = alerts.filter(
      (alert) => alert.active && new Date(alert.nextRunAt).getTime() <= now,
    );
    if (moved.length) {
      for (const alert of moved) {
        alert.nextRunAt = nextWindow(nowDate).toISOString();
        alert.sendWindowStart = alert.sendWindowStart ?? WINDOW_START;
        alert.sendWindowEnd = alert.sendWindowEnd ?? WINDOW_END;
        alert.timezone = alert.timezone || ALERT_TIMEZONE;
      }
      await writeAlerts(alerts);
      console.log(
        `[job-alerts] held ${moved.length} alert(s) until ${nextWindow(nowDate).toISOString()}`,
      );
    }
    return;
  }

  const due = alerts.filter(
    (alert) =>
      alert.active &&
      !running.has(alert.id) &&
      new Date(alert.nextRunAt).getTime() <= now,
  );
  for (const alert of due) {
    if (running.has(alert.id)) continue;
    running.add(alert.id);
    try {
      console.log(`[job-alerts] running ${alert.id} for ${alert.email}`);
      const result = await executeAlert(alert);
      console.log(`[job-alerts] ${alert.id}: ${result.message}`);
    } catch (err) {
      console.error(`[job-alerts] ${alert.id} failed:`, (err as Error).message);
      running.delete(alert.id);
      const stored = await getStoredJobAlert(alert.id);
      if (stored) {
        stored.lastStatus = "failed";
        stored.lastError = (err as Error).message;
        stored.nextRunAt = scheduleNext(stored.intervalHours);
        await saveStoredAlert(stored);
      }
      continue;
    }
    running.delete(alert.id);
  }
}

export function startJobAlertScheduler(): void {
  if (timer) return;
  const kick = () => {
    checkDueAlerts().catch((err) =>
      console.error("[job-alerts] scheduler error:", err.message),
    );
  };
  timer = setInterval(kick, CHECK_EVERY_MS);
  // First check shortly after boot so a restart doesn't skip a due alert.
  setTimeout(kick, 20_000);
  console.log("[job-alerts] scheduler started (checks every 5 minutes)");
}
