import fs from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";
import slugify from "slugify";
import type {
  Analysis,
  Domain,
  Profile,
  PublicProfile,
  StudioProfile,
  Theme,
} from "../src/shared/profile.js";
import { DOMAIN_LABELS, DOMAIN_STATEMENTS } from "../src/shared/profile.js";
import type { RagChunk } from "./rag.js";
import { primaryUsername } from "./auth.js";

export type StoredProfile = Profile & {
  id: string;
  slug: string;
  owner: string;
  createdAt: string;
  updatedAt: string;
  published: boolean;
  demo: boolean;
  analysis: Analysis;
  source: { file: string; words: number; chunks: number };
  rag: RagChunk[];
  resumeText: string;
};

type Database = {
  version: 1;
  home: string | null;
  profiles: StoredProfile[];
};

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const LEADS_FILE = path.join(DATA_DIR, "leads.json");

let db: Database = { version: 1, home: null, profiles: [] };
let writeChain: Promise<void> = Promise.resolve();

export async function initStore(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    db = JSON.parse(raw);
    if (!Array.isArray(db.profiles)) db = { version: 1, home: null, profiles: [] };
  } catch {
    db = { version: 1, home: null, profiles: [] };
  }
  console.log(`[store] ${db.profiles.length} profiles, home=${db.home ?? "none"}`);
}

function save(): Promise<void> {
  const payload = JSON.stringify(db);
  writeChain = writeChain.then(async () => {
    const tmp = `${DB_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, DB_FILE);
  });
  return writeChain;
}

function ensureFocus<T extends { skills: Profile["skills"]; focus?: Profile["focus"] }>(
  p: T,
): T & { focus: Profile["focus"] } {
  if (p.focus?.domain) return p as T & { focus: Profile["focus"] };
  const domain: Domain = "fullstack";
  return {
    ...p,
    focus: {
      domain,
      label: DOMAIN_LABELS[domain],
      keywords: p.skills.primary.slice(0, 4),
      statement: DOMAIN_STATEMENTS[domain],
    },
  };
}

export function publicProfile(p: StoredProfile): PublicProfile {
  const { rag, resumeText, analysis, source, ...rest } = p;
  void rag;
  void resumeText;
  void analysis;
  void source;
  return ensureFocus(rest);
}

export function studioProfile(p: StoredProfile): StudioProfile {
  const { rag, resumeText, ...rest } = p;
  void rag;
  void resumeText;
  return ensureFocus(rest);
}

export function getBySlug(slug: string): StoredProfile | undefined {
  return db.profiles.find((p) => p.slug === slug);
}

export function ownerOfProfile(p: StoredProfile): string {
  return p.owner || primaryUsername();
}

export function getById(id: string, owner?: string): StoredProfile | undefined {
  const profile = db.profiles.find((p) => p.id === id);
  if (!profile) return undefined;
  return !owner || ownerOfProfile(profile) === owner ? profile : undefined;
}

export function getHome(): StoredProfile | undefined {
  if (db.home) {
    const p = getBySlug(db.home);
    if (p?.published) return p;
  }
  return db.profiles
    .filter((p) => p.published)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export function listProfiles(owner?: string): StoredProfile[] {
  const profiles = owner
    ? db.profiles.filter((p) => ownerOfProfile(p) === owner)
    : db.profiles;
  return [...profiles].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function uniqueSlug(base: string, excludeId?: string): string {
  const clean =
    slugify(base, { lower: true, strict: true, trim: true }).slice(0, 32) || "portfolio";
  let candidate = clean;
  let n = 2;
  while (db.profiles.some((p) => p.slug === candidate && p.id !== excludeId)) {
    candidate = `${clean}-${n++}`;
  }
  return candidate;
}

export async function insertProfile(input: {
  profile: Profile;
  analysis: Analysis;
  rag: RagChunk[];
  resumeText: string;
  file: string;
  words: number;
  owner: string;
  demo?: boolean;
}): Promise<StoredProfile> {
  const now = new Date().toISOString();
  const stored: StoredProfile = {
    owner: input.owner,
    ...input.profile,
    id: nanoid(12),
    slug: uniqueSlug(input.profile.identity.name || "portfolio"),
    createdAt: now,
    updatedAt: now,
    published: false,
    demo: Boolean(input.demo),
    analysis: input.analysis,
    source: { file: input.file, words: input.words, chunks: input.rag.length },
    rag: input.rag,
    resumeText: input.resumeText,
  };
  db.profiles.push(stored);
  await save();
  return stored;
}

export async function updateProfile(
  id: string,
  patch: Partial<Pick<StoredProfile, "slug" | "published" | "theme" | "template" | "demo">>,
): Promise<StoredProfile | undefined> {
  const p = getById(id);
  if (!p) return undefined;
  Object.assign(p, patch, { updatedAt: new Date().toISOString() });
  await save();
  return p;
}

export async function editProfile(
  id: string,
  patch: {
    name?: string;
    headline?: string;
    summary?: string;
    email?: string;
    location?: string;
    availability?: string;
    tagline?: string;
    theme?: Theme;
    template?: StoredProfile["template"];
    slug?: string;
  },
): Promise<StoredProfile | undefined> {
  const p = getById(id);
  if (!p) return undefined;
  if (patch.name) {
    p.identity.name = patch.name.slice(0, 80);
    p.identity.firstName = patch.name.trim().split(/\s+/)[0] || "";
  }
  if (patch.headline) p.identity.headline = patch.headline.slice(0, 120);
  if (patch.tagline) p.identity.tagline = patch.tagline.slice(0, 220);
  if (patch.summary) p.identity.summary = patch.summary.slice(0, 700);
  if (patch.email !== undefined) p.identity.email = patch.email.slice(0, 120);
  if (patch.location !== undefined) p.identity.location = patch.location.slice(0, 100);
  if (patch.availability) p.availability = patch.availability.slice(0, 100);
  if (patch.theme) p.theme = patch.theme;
  if (patch.template) p.template = patch.template;
  if (patch.slug) p.slug = uniqueSlug(patch.slug, p.id);
  p.updatedAt = new Date().toISOString();
  await save();
  return p;
}

export async function deleteProfile(id: string): Promise<boolean> {
  const before = db.profiles.length;
  const p = getById(id);
  if (!p) return false;
  db.profiles = db.profiles.filter((x) => x.id !== id);
  if (db.home === p.slug) db.home = null;
  await save();
  return db.profiles.length < before;
}

export async function setHome(slug: string): Promise<void> {
  db.home = slug;
  await save();
}

export type Lead = {
  id: string;
  slug: string;
  name: string;
  email: string;
  budget: string;
  message: string;
  ip: string;
  createdAt: string;
};

export async function readLeads(): Promise<Lead[]> {
  try {
    const raw = await fs.readFile(LEADS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as Lead[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
  } catch {
    return [];
  }
}

export async function saveLead(lead: {
  slug: string;
  name: string;
  email: string;
  budget: string;
  message: string;
  ip: string;
}): Promise<void> {
  let leads: unknown[] = [];
  try {
    leads = JSON.parse(await fs.readFile(LEADS_FILE, "utf8"));
    if (!Array.isArray(leads)) leads = [];
  } catch {
    leads = [];
  }
  leads.push({ id: nanoid(10), ...lead, createdAt: new Date().toISOString() });
  await fs.writeFile(LEADS_FILE, JSON.stringify(leads, null, 2), { encoding: "utf8", mode: 0o600 });
}
