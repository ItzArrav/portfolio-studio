import fs from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";
import { primaryUsername, listUsers } from "./auth.js";
import { hasMailTransport, sendMail } from "./mailer.js";
import type { TailoredResume } from "../src/shared/resume.js";
import type { JobPreferences } from "../src/shared/jobs.js";
import {
  INTERVIEW_MODES,
  INTERVIEW_STAGES,
  type EmailTemplate,
  type Interview,
  type InterviewMode,
  type InterviewStage,
  type ResumeVersion,
  type SavedSearch,
} from "../src/shared/workspace.js";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const FILES = {
  interviews: path.join(DATA_DIR, "interviews.json"),
  resumes: path.join(DATA_DIR, "resumeVersions.json"),
  searches: path.join(DATA_DIR, "savedSearches.json"),
  templates: path.join(DATA_DIR, "emailTemplates.json"),
};

const CAPS = { interviews: 300, resumes: 100, searches: 50, templates: 50 };

let chain: Promise<void> = Promise.resolve();

async function readList<T>(file: string): Promise<T[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeList<T>(file: string, items: T[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, file);
  });
  await chain;
}

function owned<T extends { owner?: string }>(items: T[], owner: string): T[] {
  return items.filter((item) => (item.owner || primaryUsername()) === owner);
}

function trim(value: unknown, max: number): string {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function email(value: unknown): string | undefined {
  const address = trim(value, 200).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : undefined;
}

function iso(value: unknown): string | undefined {
  const date = new Date(String(value || ""));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/* ------------------------------- interviews ------------------------------ */

export async function listInterviews(owner: string): Promise<Interview[]> {
  const items = owned(await readList<Interview>(FILES.interviews), owner);
  return items.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

export async function listAllInterviews(): Promise<Interview[]> {
  return readList<Interview>(FILES.interviews);
}

export async function createInterview(
  owner: string,
  input: Record<string, unknown>,
): Promise<Interview> {
  const scheduledAt = iso(input.scheduledAt);
  if (!scheduledAt) throw new Error("Add a valid interview date and time.");
  const stage = INTERVIEW_STAGES.includes(input.stage as InterviewStage)
    ? (input.stage as InterviewStage)
    : "screen";
  const mode = INTERVIEW_MODES.includes(input.mode as InterviewMode)
    ? (input.mode as InterviewMode)
    : "video";
  const now = new Date().toISOString();
  const interview: Interview = {
    id: nanoid(12),
    owner,
    applicationId: trim(input.applicationId, 40) || undefined,
    jobTitle: trim(input.jobTitle, 160) || "Interview",
    company: trim(input.company, 160),
    stage,
    scheduledAt,
    mode,
    notes: trim(input.notes, 2_000),
    reminderEmail: email(input.reminderEmail),
    reminderAt: iso(input.reminderAt),
    done: false,
    createdAt: now,
    updatedAt: now,
  };
  const all = await readList<Interview>(FILES.interviews);
  const mine = owned(all, owner);
  const others = all.filter((item) => (item.owner || primaryUsername()) !== owner);
  const next = [...mine, interview]
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
    .slice(-CAPS.interviews);
  await writeList(FILES.interviews, [...others, ...next]);
  return interview;
}

export async function updateInterview(
  id: string,
  owner: string,
  patch: Record<string, unknown>,
): Promise<Interview | undefined> {
  const all = await readList<Interview>(FILES.interviews);
  const index = all.findIndex(
    (item) => item.id === id && (item.owner || primaryUsername()) === owner,
  );
  if (index < 0) return undefined;
  const current = all[index];
  const next: Interview = { ...current };
  if (patch.jobTitle !== undefined) next.jobTitle = trim(patch.jobTitle, 160) || current.jobTitle;
  if (patch.company !== undefined) next.company = trim(patch.company, 160);
  if (patch.stage !== undefined && INTERVIEW_STAGES.includes(patch.stage as InterviewStage)) {
    next.stage = patch.stage as InterviewStage;
  }
  if (patch.mode !== undefined && INTERVIEW_MODES.includes(patch.mode as InterviewMode)) {
    next.mode = patch.mode as InterviewMode;
  }
  if (patch.scheduledAt !== undefined) {
    const value = iso(patch.scheduledAt);
    if (value) next.scheduledAt = value;
  }
  if (patch.notes !== undefined) next.notes = trim(patch.notes, 2_000);
  if (patch.reminderEmail !== undefined) {
    next.reminderEmail = email(patch.reminderEmail);
  }
  if (patch.reminderAt !== undefined) {
    next.reminderAt = iso(patch.reminderAt);
    next.reminderSentAt = undefined;
  }
  if (patch.done !== undefined) next.done = Boolean(patch.done);
  next.updatedAt = new Date().toISOString();
  all[index] = next;
  await writeList(FILES.interviews, all);
  return next;
}

export async function deleteInterview(id: string, owner: string): Promise<boolean> {
  const all = await readList<Interview>(FILES.interviews);
  const next = all.filter(
    (item) => !(item.id === id && (item.owner || primaryUsername()) === owner),
  );
  if (next.length === all.length) return false;
  await writeList(FILES.interviews, next);
  return true;
}

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function icsDate(value: string): string {
  return new Date(value)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

export function interviewsToIcs(interviews: Interview[]): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Portfolio Jobs//Interviews//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const item of interviews) {
    const start = new Date(item.scheduledAt);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const summary = `Interview: ${item.jobTitle}${item.company ? ` at ${item.company}` : ""}`;
    const description = [
      `Stage: ${item.stage}`,
      `Mode: ${item.mode}`,
      item.notes ? `Notes: ${item.notes}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id}@portfolio-jobs`,
      `DTSTAMP:${icsDate(new Date().toISOString())}`,
      `DTSTART:${icsDate(start.toISOString())}`,
      `DTEND:${icsDate(end.toISOString())}`,
      `SUMMARY:${icsEscape(summary)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      "STATUS:CONFIRMED",
      "BEGIN:VALARM",
      "TRIGGER:-PT30M",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsEscape(summary)}`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

/* ----------------------------- resume versions ---------------------------- */

export async function listResumeVersions(owner: string): Promise<ResumeVersion[]> {
  const items = owned(await readList<ResumeVersion>(FILES.resumes), owner);
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createResumeVersion(
  owner: string,
  name: string,
  resume: TailoredResume,
): Promise<ResumeVersion> {
  if (!resume || typeof resume !== "object") throw new Error("Resume is required.");
  const now = new Date().toISOString();
  const version: ResumeVersion = {
    id: nanoid(12),
    owner,
    name:
      trim(name, 120) ||
      `${resume.target?.role || "Resume"}${resume.target?.company ? ` — ${resume.target.company}` : ""}`,
    targetRole: trim(resume.target?.role, 120),
    company: trim(resume.target?.company, 120),
    resume,
    createdAt: now,
    updatedAt: now,
  };
  const all = await readList<ResumeVersion>(FILES.resumes);
  const mine = owned(all, owner);
  const others = all.filter((item) => (item.owner || primaryUsername()) !== owner);
  await writeList(FILES.resumes, [...others, ...[version, ...mine].slice(0, CAPS.resumes)]);
  return version;
}

export async function getResumeVersion(
  owner: string,
  id: string,
): Promise<ResumeVersion | undefined> {
  return owned(await readList<ResumeVersion>(FILES.resumes), owner).find(
    (item) => item.id === id,
  );
}

export async function deleteResumeVersion(owner: string, id: string): Promise<boolean> {
  const all = await readList<ResumeVersion>(FILES.resumes);
  const next = all.filter(
    (item) => !(item.id === id && (item.owner || primaryUsername()) === owner),
  );
  if (next.length === all.length) return false;
  await writeList(FILES.resumes, next);
  return true;
}

/* ------------------------------ saved searches ---------------------------- */

export async function listSavedSearches(owner: string): Promise<SavedSearch[]> {
  const items = owned(await readList<SavedSearch>(FILES.searches), owner);
  return items.sort((a, b) => (b.lastRunAt || b.createdAt).localeCompare(a.lastRunAt || a.createdAt));
}

export async function getSavedSearch(
  owner: string,
  id: string,
): Promise<SavedSearch | undefined> {
  return owned(await readList<SavedSearch>(FILES.searches), owner).find(
    (item) => item.id === id,
  );
}

export async function createSavedSearch(
  owner: string,
  name: string,
  preferences: JobPreferences,
  resumeText: string,
): Promise<SavedSearch> {
  const record: SavedSearch = {
    id: nanoid(12),
    owner,
    name: trim(name, 120) || `${preferences.roles || "Saved"} search`,
    preferences,
    resumeText,
    createdAt: new Date().toISOString(),
  };
  const all = await readList<SavedSearch>(FILES.searches);
  const mine = owned(all, owner);
  const others = all.filter((item) => (item.owner || primaryUsername()) !== owner);
  await writeList(FILES.searches, [...others, ...[record, ...mine].slice(0, CAPS.searches)]);
  return record;
}

export async function deleteSavedSearch(owner: string, id: string): Promise<boolean> {
  const all = await readList<SavedSearch>(FILES.searches);
  const next = all.filter(
    (item) => !(item.id === id && (item.owner || primaryUsername()) === owner),
  );
  if (next.length === all.length) return false;
  await writeList(FILES.searches, next);
  return true;
}

export async function markSavedSearchRun(owner: string, id: string): Promise<void> {
  const all = await readList<SavedSearch>(FILES.searches);
  const item = all.find(
    (entry) => entry.id === id && (entry.owner || primaryUsername()) === owner,
  );
  if (!item) return;
  item.lastRunAt = new Date().toISOString();
  await writeList(FILES.searches, all);
}

/* ------------------------------ email templates --------------------------- */

export async function listTemplates(owner: string): Promise<EmailTemplate[]> {
  const items = owned(await readList<EmailTemplate>(FILES.templates), owner);
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createTemplate(
  owner: string,
  input: Record<string, unknown>,
): Promise<EmailTemplate> {
  const now = new Date().toISOString();
  const template: EmailTemplate = {
    id: nanoid(12),
    owner,
    name: trim(input.name, 120) || "Untitled template",
    subject: trim(input.subject, 200),
    body: trim(input.body, 8_000),
    createdAt: now,
    updatedAt: now,
  };
  const all = await readList<EmailTemplate>(FILES.templates);
  const mine = owned(all, owner);
  const others = all.filter((item) => (item.owner || primaryUsername()) !== owner);
  await writeList(FILES.templates, [...others, ...[template, ...mine].slice(0, CAPS.templates)]);
  return template;
}

export async function updateTemplate(
  owner: string,
  id: string,
  input: Record<string, unknown>,
): Promise<EmailTemplate | undefined> {
  const all = await readList<EmailTemplate>(FILES.templates);
  const index = all.findIndex(
    (item) => item.id === id && (item.owner || primaryUsername()) === owner,
  );
  if (index < 0) return undefined;
  const next = {
    ...all[index],
    name: input.name !== undefined ? trim(input.name, 120) : all[index].name,
    subject: input.subject !== undefined ? trim(input.subject, 200) : all[index].subject,
    body: input.body !== undefined ? trim(input.body, 8_000) : all[index].body,
    updatedAt: new Date().toISOString(),
  };
  all[index] = next;
  await writeList(FILES.templates, all);
  return next;
}

export async function deleteTemplate(owner: string, id: string): Promise<boolean> {
  const all = await readList<EmailTemplate>(FILES.templates);
  const next = all.filter(
    (item) => !(item.id === id && (item.owner || primaryUsername()) === owner),
  );
  if (next.length === all.length) return false;
  await writeList(FILES.templates, next);
  return true;
}

/* -------------------------------- reminders ------------------------------- */

const REMINDER_CHECK_MS = 10 * 60 * 1000;

export function startInterviewReminders(): void {
  const check = async () => {
    if (!hasMailTransport()) return;
    const all = await readList<Interview>(FILES.interviews);
    const now = Date.now();
    const users = listUsers();
    let changed = false;
    for (const item of all) {
      if (item.done || item.reminderSentAt || !item.reminderAt) continue;
      const reminderAt = new Date(item.reminderAt).getTime();
      const scheduledAt = new Date(item.scheduledAt).getTime();
      if (reminderAt > now) continue;
      if (scheduledAt < now - 60 * 60 * 1000) continue;
      const owner = item.owner || primaryUsername();
      const recipient =
        item.reminderEmail || users.find((user) => user.username === owner)?.email;
      if (!recipient) continue;
      const outcome = await sendMail({
        to: recipient,
        subject: `Interview reminder: ${item.jobTitle}${item.company ? ` at ${item.company}` : ""}`,
        text: [
          `Your ${item.stage} interview is coming up.`,
          `${new Date(item.scheduledAt).toLocaleString()} · ${item.mode}`,
          item.notes ? `\nNotes: ${item.notes}` : "",
          "\nManage it in Portfolio Jobs → Workspace.",
        ].join("\n"),
      });
      if (outcome.status === "sent") {
        item.reminderSentAt = new Date().toISOString();
        changed = true;
        console.log(`[interviews] reminder sent for ${item.id}`);
      }
    }
    if (changed) await writeList(FILES.interviews, all);
  };
  setInterval(() => {
    void check().catch((err) =>
      console.warn("[interviews] reminder check failed:", (err as Error).message),
    );
  }, REMINDER_CHECK_MS);
  void check().catch(() => {});
}
