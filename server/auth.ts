import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { Request, Response } from "express";
import { decryptJson, encryptJson } from "./secrets.js";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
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
  totpSecret?: string;
  totpEnabled?: boolean;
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
  twoFactorEnabled?: boolean;
};

let users: StoredUser[] = [];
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

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(value: string): Buffer {
  const clean = value.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let current = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    current = (current << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((current >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totpAt(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function verifyTotp(secret: string, code: string): boolean {
  if (!secret || !/^\d{6}$/.test(code.trim())) return false;
  const counter = Math.floor(Date.now() / 30_000);
  for (let offset = -1; offset <= 1; offset += 1) {
    const expected = Buffer.from(totpAt(secret, counter + offset));
    const candidate = Buffer.from(code.trim());
    if (
      expected.length === candidate.length &&
      crypto.timingSafeEqual(expected, candidate)
    ) {
      return true;
    }
  }
  return false;
}

function findStoredUser(id: string): StoredUser | undefined {
  return users.find((entry) => entry.id === id);
}

function encodeTotpSecret(secret: string): string {
  return `enc:${encryptJson(secret)}`;
}

function decodeTotpSecret(value: string | undefined): string {
  if (!value) return "";
  if (!value.startsWith("enc:")) return value;
  try {
    return String(decryptJson(value.slice(4)));
  } catch {
    return "";
  }
}

export async function markLogin(user: StoredUser): Promise<void> {
  user.lastLoginAt = new Date().toISOString();
  await persistUsers();
}

export function twoFactorStatus(userId: string): { enabled: boolean } | null {
  const user = findStoredUser(userId);
  if (!user) return null;
  return { enabled: Boolean(user.totpEnabled) };
}

export async function setupTwoFactor(
  userId: string,
): Promise<{ secret: string; otpauth: string } | { error: string }> {
  const user = findStoredUser(userId);
  if (!user) return { error: "User not found." };
  if (user.totpEnabled) return { error: "Two-factor authentication is already enabled." };
  const secret = base32Encode(crypto.randomBytes(20));
  user.totpSecret = encodeTotpSecret(secret);
  user.totpEnabled = false;
  await persistUsers();
  const issuer = encodeURIComponent("Portfolio Jobs");
  const account = encodeURIComponent(user.username);
  return {
    secret,
    otpauth: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`,
  };
}

export async function enableTwoFactor(
  userId: string,
  code: string,
): Promise<{ error?: string }> {
  const user = findStoredUser(userId);
  if (!user) return { error: "User not found." };
  if (!user.totpSecret) return { error: "Start two-factor setup first." };
  if (!verifyTotp(decodeTotpSecret(user.totpSecret), code)) {
    return { error: "That authenticator code is wrong." };
  }
  user.totpEnabled = true;
  await persistUsers();
  return {};
}

export async function disableTwoFactor(
  userId: string,
  code: string,
): Promise<{ error?: string }> {
  const user = findStoredUser(userId);
  if (!user) return { error: "User not found." };
  if (!user.totpEnabled) return {};
  if (!user.totpSecret || !verifyTotp(decodeTotpSecret(user.totpSecret), code)) {
    return { error: "That authenticator code is wrong." };
  }
  delete user.totpSecret;
  user.totpEnabled = false;
  await persistUsers();
  return {};
}

export function verifyUserTwoFactor(user: StoredUser, code: string): boolean {
  return Boolean(
    user.totpEnabled &&
      user.totpSecret &&
      verifyTotp(decodeTotpSecret(user.totpSecret), code),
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
    twoFactorEnabled: Boolean(user.totpEnabled),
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

export async function authenticate(
  identifier: string,
  password: string,
): Promise<StoredUser | null> {
  if (!ready) return null;
  const value = identifier.trim().toLowerCase();
  const user = users.find(
    (entry) =>
      entry.username.toLowerCase() === value ||
      (entry.email ? entry.email.toLowerCase() === value : false),
  );
  if (!user || !user.active) return null;
  if (!verifyPassword(user, password)) return null;
  return user;
}

export function primaryUsername(): string {
  return users[0]?.username || process.env.AUTH_USERNAME || "Cool_Arrav";
}

export async function register(
  usernameInput: string,
  password: string,
): Promise<{ user?: StoredUser; error?: string }> {
  if (!ready) return { error: "Authentication is still starting." };
  const username = usernameInput.trim();
  const usernameError = validUsername(username);
  if (usernameError) return { error: usernameError };
  const passwordError = validPassword(password);
  if (passwordError) return { error: passwordError };
  if (users.some((entry) => entry.username.toLowerCase() === username.toLowerCase())) {
    return { error: "That username is already taken." };
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const user: StoredUser = {
    id: crypto.randomBytes(8).toString("hex"),
    username,
    salt,
    hash: hashPassword(password, salt),
    role: "user",
    active: true,
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };
  users.push(user);
  await persistUsers();
  console.log(`[auth] created account ${username}`);
  return { user };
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

// Only mark cookies Secure when the public URL is served over HTTPS.
// Behind a plain-HTTP reverse proxy a Secure cookie would be dropped by the browser.
const SECURE_COOKIES = /^https:\/\//i.test(process.env.PUBLIC_URL || "");

export function setSessionCookie(res: Response, user: StoredUser): void {
  res.cookie(COOKIE_NAME, tokenFor(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: SECURE_COOKIES,
    maxAge: SESSION_MS,
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: SECURE_COOKIES,
    path: "/",
  });
}
