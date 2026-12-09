import fs from "node:fs/promises";
import path from "node:path";

/**
 * Per-user log of jobs already shown. Searches filter these out by default so
 * the same posting does not re-enter future shortlists.
 */

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const SEEN_FILE = path.join(DATA_DIR, "seenJobs.json");
const TTL_DAYS = Math.min(
  365,
  Math.max(7, Number(process.env.SEEN_JOBS_TTL_DAYS || 90)),
);
const MAX_PER_OWNER = 5000;

type SeenJob = {
  owner: string;
  key: string;
  url: string;
  title: string;
  company: string;
  firstSeenAt: string;
  lastSeenAt: string;
};

let chain: Promise<void> = Promise.resolve();

export function seenKey(job: {
  url?: string;
  title?: string;
  company?: string;
}): string {
  const url = (job.url || "").trim();
  if (url) {
    try {
      const parsed = new URL(url);
      parsed.search = "";
      parsed.hash = "";
      const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
      const pathname = parsed.pathname.replace(/\/+$/, "").toLowerCase();
      return `${host}${pathname}`;
    } catch {
      return url.toLowerCase();
    }
  }
  return `t:${(job.company || "").trim().toLowerCase()}|${(job.title || "")
    .trim()
    .toLowerCase()}`;
}

async function readAll(): Promise<SeenJob[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(SEEN_FILE, "utf8"));
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - TTL_DAYS * 86_400_000;
    return parsed.filter(
      (item: SeenJob) =>
        item?.lastSeenAt && new Date(item.lastSeenAt).getTime() > cutoff,
    );
  } catch {
    return [];
  }
}

async function writeAll(items: SeenJob[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${SEEN_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, SEEN_FILE);
  });
  await chain;
}

export async function loadSeenKeys(owner: string): Promise<Set<string>> {
  const items = await readAll();
  return new Set(
    items.filter((item) => item.owner === owner).map((item) => item.key),
  );
}

export async function markJobsSeen(
  owner: string,
  jobs: Array<{ url?: string; title?: string; company?: string }>,
): Promise<void> {
  if (!owner || !jobs.length) return;
  const items = await readAll();
  const now = new Date().toISOString();
  const byKey = new Map<string, SeenJob>();
  for (const item of items) {
    if (item.owner === owner) byKey.set(item.key, item);
  }
  for (const job of jobs) {
    const key = seenKey(job);
    const existing = byKey.get(key);
    byKey.set(key, {
      owner,
      key,
      url: job.url || "",
      title: job.title || "",
      company: job.company || "",
      firstSeenAt: existing?.firstSeenAt || now,
      lastSeenAt: now,
    });
  }

  let mine = [...byKey.values()];
  if (mine.length > MAX_PER_OWNER) {
    mine = mine
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
      .slice(0, MAX_PER_OWNER);
  }
  const others = items.filter((item) => item.owner !== owner);
  await writeAll([...others, ...mine]);
}

export async function clearSeenJobs(owner: string): Promise<number> {
  const items = await readAll();
  const next = items.filter((item) => item.owner !== owner);
  const removed = items.length - next.length;
  if (removed) await writeAll(next);
  return removed;
}
