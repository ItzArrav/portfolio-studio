import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readSecretJson, writeSecretJson } from "./secrets.js";

const DATA_DIR = path.resolve("data");
const TOKEN_FILE = path.join(DATA_DIR, "lazee-oauth.json");
const PENDING_FILE = path.join(DATA_DIR, "lazee-oauth-pending.json");
const CLIENT_FILE = path.join(DATA_DIR, "lazee-client.json");
const MCP_URL = (process.env.LAZEE_MCP_URL || "https://lazee.dev/mcp").trim();
const PUBLIC_URL = (
  process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3002}`
).replace(/\/$/, "");
const REDIRECT_URI = (
  process.env.LAZEE_REDIRECT_URI || `${PUBLIC_URL}/api/lazee/callback`
).trim();

type TokenSet = {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_at: number;
  obtained_at: number;
  client_id?: string;
  redirect_uri?: string;
};

type PendingAuth = {
  state: string;
  verifier: string;
  redirect_uri: string;
  created_at: number;
};

type AuthMetadata = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
};

let metadataCache: { expires: number; value: AuthMetadata } | null = null;
let refreshInFlight: Promise<TokenSet | null> | null = null;

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

function pkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function readTokens(): TokenSet | null {
  const stored = readSecretJson<TokenSet>(TOKEN_FILE);
  if (!stored) return null;
  if (stored.legacy) {
    // Migrate the old plaintext JSON token file to encrypted storage.
    writeSecretJson(TOKEN_FILE, stored.value);
  }
  return stored.value;
}

function saveTokens(tokens: TokenSet) {
  writeSecretJson(TOKEN_FILE, tokens);
}

export function hasLazeeConnection(): boolean {
  const tokens = readTokens();
  return Boolean(tokens?.access_token || tokens?.refresh_token);
}

async function metadata(): Promise<AuthMetadata> {
  if (metadataCache && metadataCache.expires > Date.now()) return metadataCache.value;
  const url = new URL("/.well-known/oauth-authorization-server", MCP_URL).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Lazee OAuth metadata failed (${res.status}).`);
  const value = (await res.json()) as AuthMetadata;
  if (!value.authorization_endpoint || !value.token_endpoint) {
    throw new Error("Lazee OAuth metadata is incomplete.");
  }
  metadataCache = { expires: Date.now() + 6 * 60 * 60 * 1000, value };
  return value;
}

function configuredClientId(): string {
  const fromEnv = String(process.env.LAZEE_CLIENT_ID || "").trim();
  if (fromEnv) return fromEnv;
  const stored = readJson<{ client_id?: string }>(CLIENT_FILE);
  return String(stored?.client_id || "").trim();
}

async function registerClient(): Promise<string> {
  const meta = await metadata();
  if (!meta.registration_endpoint) {
    throw new Error("Lazee does not expose dynamic client registration.");
  }
  const res = await fetch(meta.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Portfolio Studio Job Search",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "jobs:read",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    client_id?: string;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !body.client_id) {
    throw new Error(
      `Lazee client registration failed (${res.status}): ${
        body.error_description || body.error || "no client id"
      }`,
    );
  }
  writeJson(CLIENT_FILE, {
    client_id: body.client_id,
    redirect_uri: REDIRECT_URI,
    created_at: Date.now(),
  });
  return body.client_id;
}

export async function lazeeConnectUrl(): Promise<string> {
  const meta = await metadata();
  const clientId = configuredClientId() || (await registerClient());
  const state = randomToken(24);
  const verifier = randomToken(48);
  const pending: PendingAuth = {
    state,
    verifier,
    redirect_uri: REDIRECT_URI,
    created_at: Date.now(),
  };
  writeJson(PENDING_FILE, pending);

  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("code_challenge", pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("scope", "jobs:read");
  url.searchParams.set("resource", MCP_URL);
  return url.toString();
}

export async function handleLazeeCallback(query: {
  code?: unknown;
  state?: unknown;
  error?: unknown;
  error_description?: unknown;
}): Promise<void> {
  const error = String(query.error || "").trim();
  if (error) {
    throw new Error(
      `Lazee sign-in was not completed: ${
        String(query.error_description || error).slice(0, 200)
      }`,
    );
  }

  const code = String(query.code || "").trim();
  const state = String(query.state || "").trim();
  const pending = readJson<PendingAuth>(PENDING_FILE);
  if (!code || !state || !pending || pending.state !== state) {
    throw new Error("Lazee sign-in state did not match. Start the connection again.");
  }
  if (Date.now() - pending.created_at > 15 * 60 * 1000) {
    throw new Error("Lazee sign-in took too long. Start the connection again.");
  }

  const meta = await metadata();
  const clientId = configuredClientId();
  if (!clientId) throw new Error("Lazee client id is missing.");

  const res = await fetch(meta.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: pending.redirect_uri,
      client_id: clientId,
      code_verifier: pending.verifier,
      resource: MCP_URL,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    scope?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.access_token) {
    throw new Error(
      `Lazee token exchange failed (${res.status}): ${
        body.error_description || body.error || "no access token"
      }`,
    );
  }

  const now = Date.now();
  saveTokens({
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    token_type: body.token_type,
    scope: body.scope,
    expires_at: now + Math.max(60, Number(body.expires_in || 3600)) * 1000,
    obtained_at: now,
    client_id: clientId,
    redirect_uri: pending.redirect_uri,
  });
  fs.rmSync(PENDING_FILE, { force: true });
}

async function refreshTokens(tokens: TokenSet): Promise<TokenSet | null> {
  if (!tokens.refresh_token) return null;
  const meta = await metadata();
  const clientId = tokens.client_id || configuredClientId();
  if (!clientId) return null;

  const res = await fetch(meta.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: clientId,
      resource: MCP_URL,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    scope?: string;
    expires_in?: number;
  };
  if (!res.ok || !body.access_token) return null;

  const now = Date.now();
  const next: TokenSet = {
    ...tokens,
    access_token: body.access_token,
    refresh_token: body.refresh_token || tokens.refresh_token,
    token_type: body.token_type || tokens.token_type,
    scope: body.scope || tokens.scope,
    expires_at: now + Math.max(60, Number(body.expires_in || 3600)) * 1000,
    obtained_at: now,
  };
  saveTokens(next);
  return next;
}

async function accessToken(): Promise<string | null> {
  const tokens = readTokens();
  if (!tokens) return null;
  if (tokens.access_token && tokens.expires_at > Date.now() + 90_000) {
    return tokens.access_token;
  }
  if (refreshInFlight) return (await refreshInFlight)?.access_token || null;

  refreshInFlight = refreshTokens(tokens).finally(() => {
    refreshInFlight = null;
  });
  const refreshed = await refreshInFlight;
  return refreshed?.access_token || null;
}

export async function lazeeAccessToken(): Promise<string | null> {
  return accessToken();
}

export async function callLazeeTool(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const token = await accessToken();
  if (!token) {
    throw new Error("Lazee is not connected. Open /api/lazee/connect and approve access.");
  }

  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client(
    { name: "portfolio-studio-jobs", version: "1.0.0" },
    { capabilities: {} },
  );

  try {
    await client.connect(transport);
    const result = (await client.callTool({
      name,
      arguments: args,
    })) as {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
      structuredContent?: unknown;
    };

    const text = (result.content || [])
      .map((item) => (item.type === "text" ? String(item.text || "") : ""))
      .filter(Boolean)
      .join("\n");
    if (result.isError) {
      throw new Error(text.slice(0, 300) || `Lazee tool ${name} failed.`);
    }
    if (result.structuredContent && typeof result.structuredContent === "object") {
      return result.structuredContent;
    }
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { text };
    }
  } finally {
    await client.close().catch(() => {});
  }
}

export async function lazeeStatus(): Promise<{
  connected: boolean;
  expiresAt: string | null;
  scope: string | null;
  mcpUrl: string;
}> {
  const tokens = readTokens();
  return {
    connected: Boolean(tokens?.access_token || tokens?.refresh_token),
    expiresAt: tokens?.expires_at ? new Date(tokens.expires_at).toISOString() : null,
    scope: tokens?.scope || null,
    mcpUrl: MCP_URL,
  };
}
