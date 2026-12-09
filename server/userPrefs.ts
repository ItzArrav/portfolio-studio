import fs from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const PREFS_FILE = path.join(DATA_DIR, "preferences.json");
const DEFAULT_DAILY_TARGET = 5;

type StoredPreferences = {
  owner: string;
  dailyTarget: number;
  updatedAt: string;
};

export type UserPreferences = {
  dailyTarget: number;
};

let chain: Promise<void> = Promise.resolve();

async function readAll(): Promise<StoredPreferences[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(PREFS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAll(items: StoredPreferences[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${PREFS_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, PREFS_FILE);
  });
  await chain;
}

function clampTarget(value: unknown): number {
  const target = Number(value);
  if (!Number.isFinite(target)) return DEFAULT_DAILY_TARGET;
  return Math.min(50, Math.max(1, Math.trunc(target)));
}

export async function getPreferences(owner: string): Promise<UserPreferences> {
  const items = await readAll();
  const record = items.find((item) => item.owner === owner);
  return { dailyTarget: record ? clampTarget(record.dailyTarget) : DEFAULT_DAILY_TARGET };
}

export async function savePreferences(
  owner: string,
  patch: Partial<UserPreferences>,
): Promise<UserPreferences> {
  const items = await readAll();
  const current = items.find((item) => item.owner === owner);
  const dailyTarget =
    patch.dailyTarget === undefined
      ? clampTarget(current?.dailyTarget)
      : clampTarget(patch.dailyTarget);
  const record: StoredPreferences = {
    owner,
    dailyTarget,
    updatedAt: new Date().toISOString(),
  };
  const next = current
    ? items.map((item) => (item.owner === owner ? record : item))
    : [...items, record];
  await writeAll(next);
  return { dailyTarget };
}
