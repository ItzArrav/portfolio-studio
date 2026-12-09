import fs from "node:fs/promises";
import path from "node:path";
import type {
  JobApplication,
  JobRun,
  ApplicationStatus,
  ApplicationOutreach,
} from "../src/shared/jobs.js";
import { primaryUsername } from "./auth.js";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const RUNS_FILE = path.join(DATA_DIR, "jobRuns.json");
const APPS_FILE = path.join(DATA_DIR, "applications.json");
const RUN_TTL = 90 * 24 * 60 * 60 * 1000;
const APP_TTL = 365 * 24 * 60 * 60 * 1000;
let chain: Promise<void> = Promise.resolve();

async function readArray<T>(file: string, ttl: number): Promise<T[]> {
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - ttl;
    return parsed.filter((item: any) => item?.createdAt && new Date(item.createdAt).getTime() > cutoff);
  } catch {
    return [];
  }
}

async function writeArray(file: string, items: unknown[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, file);
  });
  await chain;
}

export async function saveRun(run: JobRun): Promise<void> {
  const runs = await readArray<JobRun>(RUNS_FILE, RUN_TTL);
  runs.unshift(run);
  await writeArray(RUNS_FILE, runs.slice(0, 25));
}

export async function getRun(id: string, owner?: string): Promise<JobRun | undefined> {
  const runs = await readArray<JobRun>(RUNS_FILE, RUN_TTL);
  const run = runs.find((entry) => entry.id === id);
  if (!run) return undefined;
  return !owner || (run.owner || primaryUsername()) === owner ? run : undefined;
}

export async function listRuns(owner?: string): Promise<JobRun[]> {
  const runs = await readArray<JobRun>(RUNS_FILE, RUN_TTL);
  return runs
    .filter((run) => !owner || (run.owner || primaryUsername()) === owner)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listApplications(owner?: string): Promise<JobApplication[]> {
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  return apps
    .filter((app) => !owner || (app.owner || primaryUsername()) === owner)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveApplication(app: JobApplication): Promise<void> {
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  const index = apps.findIndex((item) => item.job.url === app.job.url);
  if (index >= 0) {
    apps[index] = { ...apps[index], ...app, id: apps[index].id, createdAt: apps[index].createdAt };
  } else {
    apps.unshift(app);
  }
  await writeArray(APPS_FILE, apps.slice(0, 200));
}

/**
 * Record an open for a tracked outreach email. Tokens are random and scoped
 * to a single outreach entry, so the public pixel endpoint can update the
 * matching record without exposing the application or owner.
 */
export async function markOutreachOpened(token: string): Promise<boolean> {
  if (!token) return false;
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  const now = new Date().toISOString();
  let found = false;
  for (const app of apps) {
    for (const item of app.outreach || []) {
      if (item.token !== token) continue;
      item.openedAt = item.openedAt || now;
      item.openCount = (item.openCount || 0) + 1;
      app.updatedAt = now;
      found = true;
    }
  }
  if (found) await writeArray(APPS_FILE, apps);
  return found;
}

export async function markOutreachReplied(token: string): Promise<boolean> {
  if (!token) return false;
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  const now = new Date().toISOString();
  let found = false;
  for (const app of apps) {
    for (const item of app.outreach || []) {
      if (item.token !== token) continue;
      if (!item.repliedAt) item.repliedAt = now;
      app.updatedAt = now;
      found = true;
    }
  }
  if (found) await writeArray(APPS_FILE, apps);
  return found;
}

export async function getApplication(
  id: string,
  owner?: string,
): Promise<JobApplication | undefined> {
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  const app = apps.find((entry) => entry.id === id);
  if (!app) return undefined;
  return !owner || (app.owner || primaryUsername()) === owner ? app : undefined;
}

export async function updateApplication(
  id: string,
  patch: {
    status?: ApplicationStatus;
    coverLetter?: string;
    outreach?: ApplicationOutreach[];
  },
  owner?: string,
): Promise<JobApplication | undefined> {
  const apps = await readArray<JobApplication>(APPS_FILE, APP_TTL);
  const index = apps.findIndex(
    (app) =>
      app.id === id && (!owner || (app.owner || primaryUsername()) === owner),
  );
  if (index < 0) return undefined;
  const app = apps[index];
  if (patch.status) {
    app.status = patch.status;
    if (
      ["applied", "interview", "offer"].includes(patch.status) &&
      !app.appliedAt
    ) {
      app.appliedAt = new Date().toISOString();
    }
  }
  if (typeof patch.coverLetter === "string") {
    app.coverLetter = patch.coverLetter.slice(0, 8000);
  }
  if (Array.isArray(patch.outreach)) {
    app.outreach = patch.outreach.slice(-50);
  }
  app.updatedAt = new Date().toISOString();
  await writeArray(APPS_FILE, apps);
  return app;
}
