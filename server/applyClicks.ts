import fs from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";

/**
 * Click tracking for Apply links inside job-alert Excel sheets.
 * Tokens are random and stored server-side, so the redirect target cannot be
 * forged from the URL.
 */

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const CLICKS_FILE = path.join(DATA_DIR, "applyClicks.json");
const TTL_DAYS = 120;
const MAX_LINKS = 8000;

export type TrackedLink = {
  token: string;
  owner: string;
  alertId: string;
  title: string;
  company: string;
  url: string;
  source: string;
  createdAt: string;
  clicks: number;
  firstClickedAt?: string;
  lastClickedAt?: string;
};

export type ClickStats = {
  clicks: number;
  uniqueJobs: number;
  recent: Array<{
    title: string;
    company: string;
    url: string;
    alertId: string;
    lastClickedAt: string;
  }>;
};

let chain: Promise<void> = Promise.resolve();

async function readAll(): Promise<TrackedLink[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(CLICKS_FILE, "utf8"));
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - TTL_DAYS * 86_400_000;
    return parsed.filter(
      (item: TrackedLink) =>
        item?.createdAt && new Date(item.createdAt).getTime() > cutoff,
    );
  } catch {
    return [];
  }
}

async function writeAll(items: TrackedLink[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${CLICKS_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, CLICKS_FILE);
  });
  await chain;
}

function safeUrl(value: string | undefined): string {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}

/**
 * Register one tracking token per job and return them in the same order.
 * Called when a digest workbook is built.
 */
export async function registerSheetLinks(
  owner: string,
  alertId: string,
  jobs: Array<{
    title?: string;
    company?: string;
    url?: string;
    source?: string;
    sourceLabel?: string;
  }>,
): Promise<string[]> {
  const items = await readAll();
  const now = new Date().toISOString();
  const tokens: string[] = [];

  for (const job of jobs) {
    const url = safeUrl(job.url);
    if (!url) {
      tokens.push("");
      continue;
    }
    const token = nanoid(20);
    items.push({
      token,
      owner,
      alertId,
      title: String(job.title || "").slice(0, 200),
      company: String(job.company || "").slice(0, 200),
      url,
      source: String(job.sourceLabel || job.source || "").slice(0, 100),
      createdAt: now,
      clicks: 0,
    });
    tokens.push(token);
  }

  const mine = items.filter((item) => item.owner === owner);
  const others = items.filter((item) => item.owner !== owner);
  const capped =
    mine.length > MAX_LINKS
      ? mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_LINKS)
      : mine;
  await writeAll([...others, ...capped]);
  return tokens;
}

export async function recordClick(token: string): Promise<TrackedLink | null> {
  if (!token) return null;
  const items = await readAll();
  const link = items.find((item) => item.token === token && item.url);
  if (!link) return null;
  const now = new Date().toISOString();
  link.clicks += 1;
  link.firstClickedAt = link.firstClickedAt || now;
  link.lastClickedAt = now;
  await writeAll(items);
  return link;
}

export async function getClickStats(owner: string): Promise<ClickStats> {
  const items = (await readAll()).filter((item) => item.owner === owner);
  const clicked = items
    .filter((item) => item.clicks > 0 && item.lastClickedAt)
    .sort((a, b) => (b.lastClickedAt || "").localeCompare(a.lastClickedAt || ""));
  return {
    clicks: clicked.reduce((total, item) => total + item.clicks, 0),
    uniqueJobs: clicked.length,
    recent: clicked.slice(0, 6).map((item) => ({
      title: item.title,
      company: item.company,
      url: item.url,
      alertId: item.alertId,
      lastClickedAt: item.lastClickedAt as string,
    })),
  };
}
