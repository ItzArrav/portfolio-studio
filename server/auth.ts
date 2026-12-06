import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { Request, Response } from "express";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const ALLOWLIST_FILE = path.join(DATA_DIR, "allowlist.json");
const SECRET_FILE = path.join(DATA_DIR, "auth-secret");
const COOKIE_NAME = "portfolio_session";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export type UserRole = "superadmin" | "user";

type StoredUser = {
  id: string;
  username: string;
  email?: string;
  salt: string;
  hash: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
};

export type SessionUser = {
  id: string;
  username: string;
  email?: string;
  role: UserRole;
};

export type PublicUser = {
  id: string;
  username: string;
  email?: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
};

export type AllowlistEntry = {
  email: string;
  addedBy: string;
  addedAt: string;
  note?: string;
  usedBy?: string;
  usedAt?: string;
};

let users: StoredUser[] = [];
let allowlist: AllowlistEntry[] = [];
let secret = "";
let ready = false;
let writeChain: Promise<void> = Promise.resolve();

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(user: StoredUser, password: string): boolean {
  const candidate = Buffer.from(hashPassword(password, user.salt), "hex");
  const expected = Buffer.from(user.hash, "hex");
  return (
    candidate.length === expected.length &&
    crypto.timingSafeEqual(candidate, expected)
  );
}

function publicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    ...(user.email ? { email: user.email } : {}),
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function persistUsers(): Promise<void> {
  const payload = JSON.stringify(users, null, 2);
  writeChain = writeChain.then(async () => {
    const tmp = `${USERS_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, USERS_FILE);
  });
  return writeChain;
}

function persistAllowlist(): Promise<void> {
  const payload = JSON.stringify(allowlist, null, 2);
  writeChain = writeChain.then(async () => {
    const tmp = `${ALLOWLIST_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, ALLOWLIST_FILE);
  });
  return writeChain;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function validEmail(email: string): string | null {
  if (!email) return "Enter the email address that was invited.";
  if (email.length > 160) return "That email address is too long.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return "Enter a valid email address.";
  }
  return null;
}

function validUsername(username: string): string | null {
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
    return "Use 3–32 letters, numbers, hyphens or underscores for the username.";
  }
  return null;
}

function validPassword(password: string): string | null {
  if (password.length < 8) return "Use a password with at least 8 characters.";
  return null;
}

export async function initAuth(): Promise<void> {
  if (ready) return;
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });

  try {
    const parsed = JSON.parse(await fs.readFile(USERS_FILE, "utf8"));
    users = Array.isArray(parsed) ? parsed : [];
  } catch {
    users = [];
  }

  try {
    const parsedAllowlist = JSON.parse(await fs.readFile(ALLOWLIST_FILE, "utf8"));
    allowlist = Array.isArray(parsedAllowlist)
      ? parsedAllowlist
          .filter((entry: any) => entry && typeof entry.email === "string")
          .map((entry: any) => ({ ...entry, email: normalizeEmail(entry.email) }))
      : [];
  } catch {
    allowlist = [];
  }

  if (!users.length) {
    const username = (process.env.AUTH_USERNAME || "Cool_Arrav").trim();
    const configuredPassword = process.env.AUTH_PASSWORD;
    const password = configuredPassword || crypto.randomBytes(12).toString("base64url");
    const salt = crypto.randomBytes(16).toString("hex");
    users = [
      {
        id: crypto.randomBytes(8).toString("hex"),
        username,
        salt,
        hash: hashPassword(password, salt),
        role: "superadmin",
        active: true,
        createdAt: new Date().toISOString(),
      },
    ];
    await persistUsers();
    console.log(`[auth] created superadmin ${username}`);
    if (!configuredPassword) {
      console.log(`[auth] generated password for ${username}: ${password}`);
      console.log("[auth] set AUTH_PASSWORD in .env to choose your own on the next re-seed.");
    }
  }

  // Migrate older records that predate roles.
  let changed = false;
  const primaryName = (process.env.AUTH_USERNAME || users[0]?.username || "").toLowerCase();
  users = users.map((user, index) => {
    const role: UserRole =
      user.role === "superadmin" || user.role === "user"
        ? user.role
        : user.username.toLowerCase() === primaryName || index === 0
          ? "superadmin"
          : "user";
    const active = typeof user.active === "boolean" ? user.active : true;
    if (role !== user.role || active !== user.active) changed = true;
    return { ...user, role, active };
  });
  if (!users.some((user) => user.role === "superadmin")) {
    users[0].role = "superadmin";
    changed = true;
  }
  if (changed) await persistUsers();

  try {
    secret = (await fs.readFile(SECRET_FILE, "utf8")).trim();
  } catch {
    secret = "";
  }
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    await fs.writeFile(SECRET_FILE, secret, { mode: 0o600 });
  }

  ready = true;
  console.log(
    `[auth] ${users.length} account${users.length === 1 ? "" : "s"} loaded · ${users.filter((user) => user.role === "superadmin").length} superadmin`,
  );
}

function signature(payload: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

function tokenFor(user: StoredUser): string {
  const payload = Buffer.from(
    JSON.stringify({ u: user.id, exp: Date.now() + SESSION_MS }),
  ).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

function parseToken(token: string): SessionUser | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = signature(payload);
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.u || Number(data.exp) < Date.now()) return null;
    const user = users.find((entry) => entry.id === data.u);
    if (!user || !user.active) return null;
    return {
      id: user.id,
      username: user.username,
      ...(user.email ? { email: user.email } : {}),
      role: user.role,
    };
  } catch {
    return null;
  }
}

function readCookie(req: Request, name: string): string {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return "";
}

export function sessionUser(req: Request): SessionUser | null {
  if (!ready) return null;
  return parseToken(readCookie(req, COOKIE_NAME));
}

export function authenticate(identifier: string, password: string): StoredUser | null {
  if (!ready) return null;
  const value = identifier.trim().toLowerCase();
  const user = users.find(
    (entry) =>
      entry.username.toLowerCase() === value ||
      (entry.email ? entry.email.toLowerCase() === value : false),
  );
  if (!user || !user.active) return null;
  if (!verifyPassword(user, password)) return null;
  user.lastLoginAt = new Date().toISOString();
  void persistUsers();
  return user;
}

export function primaryUsername(): string {
  return users[0]?.username || process.env.AUTH_USERNAME || "Cool_Arrav";
}

export async function register(
  usernameInput: string,
  password: string,
  emailInput: string,
): Promise<{ user?: StoredUser; error?: string }> {
  if (!ready) return { error: "Authentication is still starting." };
  const username = usernameInput.trim();
  const usernameError = validUsername(username);
  if (usernameError) return { error: usernameError };
  const passwordError = validPassword(password);
  if (passwordError) return { error: passwordError };
  const email = normalizeEmail(emailInput);
  const emailError = validEmail(email);
  if (emailError) return { error: emailError };
  if (users.some((entry) => entry.email?.toLowerCase() === email)) {
    return { error: "An account already exists for that email. Sign in instead." };
  }
  if (users.some((entry) => entry.username.toLowerCase() === username.toLowerCase())) {
    return { error: "That username is already taken." };
  }
  const invite = allowlist.find((entry) => entry.email === email);
  if (!invite) {
    return {
      error:
        "That email is not on the invite list. Ask the superadmin to add it in Studio → Users.",
    };
  }
  if (invite.usedBy) {
    return {
      error: "That invite has already been used. Sign in with the account it created.",
    };
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const user: StoredUser = {
    id: crypto.randomBytes(8).toString("hex"),
    username,
    email,
    salt,
    hash: hashPassword(password, salt),
    role: "user",
    active: true,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  invite.usedBy = username;
  invite.usedAt = new Date().toISOString();
  await persistUsers();
  await persistAllowlist();
  console.log(`[auth] created account ${username} <${email}>`);
  return { user };
}

/* --------------------------- allowlist ----------------------------- */

export function listAllowlist(): AllowlistEntry[] {
  return [...allowlist].sort((a, b) => a.email.localeCompare(b.email));
}

export async function addAllowlistEmail(input: {
  email: string;
  addedBy: string;
  note?: string;
}): Promise<{ entry?: AllowlistEntry; error?: string }> {
  const email = normalizeEmail(input.email);
  const emailError = validEmail(email);
  if (emailError) return { error: emailError };
  if (users.some((entry) => entry.email?.toLowerCase() === email)) {
    return { error: "That email already has an account." };
  }
  const existing = allowlist.find((entry) => entry.email === email);
  if (existing) {
    return { error: existing.usedBy ? "That email was already used to register." : "That email is already on the allowlist." };
  }
  const entry: AllowlistEntry = {
    email,
    addedBy: input.addedBy,
    addedAt: new Date().toISOString(),
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, 160) } : {}),
  };
  allowlist.push(entry);
  await persistAllowlist();
  console.log(`[auth] allowlisted ${email} by ${input.addedBy}`);
  return { entry };
}

export async function removeAllowlistEmail(
  emailInput: string,
): Promise<{ error?: string }> {
  const email = normalizeEmail(emailInput);
  const before = allowlist.length;
  allowlist = allowlist.filter((entry) => entry.email !== email);
  if (allowlist.length === before) return { error: "Email not found on the allowlist." };
  await persistAllowlist();
  return {};
}

/* ----------------------------- admin ------------------------------- */

export function isSuperadmin(req: Request): boolean {
  return sessionUser(req)?.role === "superadmin";
}

export function listUsers(): PublicUser[] {
  return users
    .map(publicUser)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function createUserByAdmin(input: {
  username: string;
  password: string;
  role?: UserRole;
  email?: string;
}): Promise<{ user?: PublicUser; error?: string }> {
  const username = input.username.trim();
  const usernameError = validUsername(username);
  if (usernameError) return { error: usernameError };
  const passwordError = validPassword(input.password);
  if (passwordError) return { error: passwordError };
  if (users.some((entry) => entry.username.toLowerCase() === username.toLowerCase())) {
    return { error: "That username is already taken." };
  }
  const email = input.email ? normalizeEmail(input.email) : "";
  if (email) {
    const emailError = validEmail(email);
    if (emailError) return { error: emailError };
    if (users.some((entry) => entry.email?.toLowerCase() === email)) {
      return { error: "That email already has an account." };
    }
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const user: StoredUser = {
    id: crypto.randomBytes(8).toString("hex"),
    username,
    ...(email ? { email } : {}),
    salt,
    hash: hashPassword(input.password, salt),
    role: input.role === "superadmin" ? "superadmin" : "user",
    active: true,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  if (email) {
    const invite = allowlist.find((entry) => entry.email === email);
    if (invite) {
      invite.usedBy = username;
      invite.usedAt = new Date().toISOString();
      await persistAllowlist();
    }
  }
  await persistUsers();
  return { user: publicUser(user) };
}

export async function updateUserByAdmin(
  actor: SessionUser,
  id: string,
  patch: { role?: UserRole; active?: boolean; password?: string },
): Promise<{ user?: PublicUser; error?: string }> {
  const target = users.find((entry) => entry.id === id);
  if (!target) return { error: "User not found." };

  if (target.id === actor.id) {
    if (patch.role && patch.role !== target.role) {
      return { error: "You cannot change your own role." };
    }
    if (patch.active === false) {
      return { error: "You cannot deactivate your own account." };
    }
  }

  const removingSuperadmin =
    target.role === "superadmin" &&
    ((patch.role && patch.role !== "superadmin") || patch.active === false);
  if (removingSuperadmin) {
    const remaining = users.filter(
      (entry) =>
        entry.id !== target.id && entry.role === "superadmin" && entry.active,
    );
    if (!remaining.length) {
      return { error: "At least one active superadmin is required." };
    }
  }

  if (patch.role === "superadmin" || patch.role === "user") {
    target.role = patch.role;
  }
  if (typeof patch.active === "boolean") target.active = patch.active;
  if (typeof patch.password === "string" && patch.password.length > 0) {
    const passwordError = validPassword(patch.password);
    if (passwordError) return { error: passwordError };
    target.salt = crypto.randomBytes(16).toString("hex");
    target.hash = hashPassword(patch.password, target.salt);
  }

  await persistUsers();
  return { user: publicUser(target) };
}

export async function deleteUserByAdmin(
  actor: SessionUser,
  id: string,
): Promise<{ error?: string }> {
  const target = users.find((entry) => entry.id === id);
  if (!target) return { error: "User not found." };
  if (target.id === actor.id) return { error: "You cannot delete your own account." };
  if (target.role === "superadmin") {
    const remaining = users.filter(
      (entry) => entry.id !== target.id && entry.role === "superadmin" && entry.active,
    );
    if (!remaining.length) {
      return { error: "At least one active superadmin is required." };
    }
  }
  users = users.filter((entry) => entry.id !== id);
  await persistUsers();
  return {};
}

export function setSessionCookie(res: Response, user: StoredUser): void {
  res.cookie(COOKIE_NAME, tokenFor(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MS,
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}
