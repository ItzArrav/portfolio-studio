import fs from "node:fs/promises";
import path from "node:path";

/**
 * User-confirmed extra skills.
 *
 * These are used only by the local matcher (score + gap suppression). They are
 * never merged into the resume text, embeddings, ATS analysis, cover letters or
 * any third-party job API.
 */

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const SKILLS_FILE = path.join(DATA_DIR, "skills.json");
const MAX_SKILLS = 100;

type StoredSkill = { owner: string; skill: string; addedAt: string };

let chain: Promise<void> = Promise.resolve();

function cleanSkill(value: unknown): string {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

async function readAll(): Promise<StoredSkill[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(SKILLS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAll(items: StoredSkill[]): Promise<void> {
  const payload = JSON.stringify(items);
  chain = chain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${SKILLS_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, SKILLS_FILE);
  });
  await chain;
}

export async function listSkills(owner: string): Promise<string[]> {
  const items = await readAll();
  return items
    .filter((item) => item.owner === owner)
    .sort((a, b) => a.addedAt.localeCompare(b.addedAt))
    .map((item) => item.skill);
}

export async function addSkills(owner: string, skills: string[]): Promise<string[]> {
  const items = await readAll();
  const existing = new Set(
    items
      .filter((item) => item.owner === owner)
      .map((item) => item.skill.toLowerCase()),
  );
  const now = new Date().toISOString();
  let added = 0;

  for (const raw of skills) {
    const skill = cleanSkill(raw);
    if (!skill) continue;
    const key = skill.toLowerCase();
    if (existing.has(key)) continue;
    existing.add(key);
    items.push({ owner, skill, addedAt: now });
    added += 1;
    if (added >= MAX_SKILLS) break;
  }

  if (added) {
    const mine = items.filter((item) => item.owner === owner);
    const others = items.filter((item) => item.owner !== owner);
    const capped = mine.slice(-MAX_SKILLS);
    await writeAll([...others, ...capped]);
  }
  return listSkills(owner);
}

export async function removeSkill(owner: string, skill: string): Promise<string[]> {
  const key = cleanSkill(skill).toLowerCase();
  if (!key) return listSkills(owner);
  const items = await readAll();
  const next = items.filter(
    (item) => !(item.owner === owner && item.skill.toLowerCase() === key),
  );
  if (next.length !== items.length) await writeAll(next);
  return listSkills(owner);
}
