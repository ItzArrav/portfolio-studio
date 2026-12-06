import type { PublicProfile, StudioProfile } from "../shared/profile";
import type { ResumeBuildResponse } from "../shared/resume";
import type {
  ApplicationStatus,
  JobAlert,
  JobAlertRunResult,
  JobApplication,
  JobPreferences,
  JobSearchResult,
} from "../shared/jobs";

const KEY_STORAGE = "portfolio-studio-key";

export function getStudioKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

export function setStudioKey(key: string) {
  localStorage.setItem(KEY_STORAGE, key.trim());
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const key = getStudioKey();
  if (key) headers.set("x-studio-key", key);
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (
    res.status === 401 &&
    !path.startsWith("/api/auth/") &&
    typeof window !== "undefined" &&
    window.location.pathname !== "/login"
  ) {
    window.location.assign("/login");
  }
  if (!res.ok) throw new Error((data as any).error || `Request failed (${res.status})`);
  return data as T;
}

export type UserRole = "superadmin" | "user";

export type AuthUser = { id: string; username: string; role: UserRole };

export type AdminUser = {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
};

export async function fetchMe(): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>("/api/auth/me");
  return data.user;
}

export async function login(username: string, password: string): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return data.user;
}

export async function registerAccount(
  username: string,
  password: string,
): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return data.user;
}

export async function logout(): Promise<void> {
  await request("/api/auth/logout", { method: "POST" });
}

export async function fetchUsers(): Promise<AdminUser[]> {
  const data = await request<{ users: AdminUser[] }>("/api/admin/users");
  return data.users || [];
}

export async function createUser(input: {
  username: string;
  password: string;
  role: UserRole;
}): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>("/api/admin/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.user;
}

export async function updateUser(
  id: string,
  patch: { role?: UserRole; active?: boolean; password?: string },
): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(`/api/admin/users/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.user;
}

export async function deleteUser(id: string): Promise<void> {
  await request(`/api/admin/users/${id}`, { method: "DELETE" });
}

export type SiteResponse = { profile: PublicProfile | null };
export type AnalyzeResponse = {
  profile: StudioProfile;
  meta: { seconds: number; chunks: number; llm: boolean };
};

export async function fetchSite(): Promise<SiteResponse> {
  return request<SiteResponse>("/api/site");
}

export async function fetchProfile(slug: string): Promise<StudioProfile> {
  const data = await request<{ profile: StudioProfile }>(`/api/profile/${encodeURIComponent(slug)}`);
  return data.profile;
}

export async function analyzeResume(
  input: { file?: File; text?: string; direction?: string },
): Promise<AnalyzeResponse> {
  const form = new FormData();
  if (input.file) form.append("resume", input.file);
  if (input.text) form.append("text", input.text);
  if (input.direction) form.append("direction", input.direction);
  return request<AnalyzeResponse>("/api/analyze", { method: "POST", body: form });
}

export async function buildResume(input: {
  file?: File;
  resumeText?: string;
  jobDescription: string;
  targetRole?: string;
  company?: string;
  latestProjectName?: string;
  latestProjectTech?: string;
  latestProjectDetails?: string;
  latestProjectLink?: string;
}): Promise<ResumeBuildResponse> {
  const form = new FormData();
  if (input.file) form.append("resume", input.file);
  if (input.resumeText) form.append("resumeText", input.resumeText);
  form.append("jobDescription", input.jobDescription);
  if (input.targetRole) form.append("targetRole", input.targetRole);
  if (input.company) form.append("company", input.company);
  if (input.latestProjectName) form.append("latestProjectName", input.latestProjectName);
  if (input.latestProjectTech) form.append("latestProjectTech", input.latestProjectTech);
  if (input.latestProjectDetails) form.append("latestProjectDetails", input.latestProjectDetails);
  if (input.latestProjectLink) form.append("latestProjectLink", input.latestProjectLink);
  return request<ResumeBuildResponse>("/api/resume/build", {
    method: "POST",
    body: form,
  });
}

export async function publishProfile(input: {
  id: string;
  slug: string;
  theme: string;
  template: string;
  setAsHome?: boolean;
}): Promise<{ url: string; slug: string; profile: StudioProfile }> {
  return request("/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateProfile(
  id: string,
  patch: Record<string, unknown>,
): Promise<StudioProfile> {
  const data = await request<{ profile: StudioProfile }>(`/api/profile/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.profile;
}

export async function deleteDraft(id: string): Promise<void> {
  await request(`/api/profile/${id}`, { method: "DELETE" });
}

export type ChatStreamHandlers = {
  onToken: (token: string) => void;
  onDone: (sources: string[]) => void;
  onError: (message: string) => void;
};

export async function chatStream(
  slug: string,
  messages: { role: "user" | "assistant"; content: string }[],
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, messages }),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).error || "The AI twin is unavailable right now.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done = false;

  while (!done) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    for (const event of events) {
      const lines = event.split("\n");
      let type = "message";
      let data = "";
      for (const line of lines) {
        if (line.startsWith("event:")) type = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      let parsed: any;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      if (type === "done") {
        handlers.onDone(parsed.sources || []);
        done = true;
      } else if (type === "error") {
        handlers.onError(parsed.error || "Something went wrong.");
        done = true;
      } else if (parsed.t) {
        handlers.onToken(parsed.t);
      }
    }
  }
}

export type Lead = {
  id: string;
  slug: string;
  name: string;
  email: string;
  budget: string;
  message: string;
  createdAt: string;
};

export async function fetchLeads(): Promise<Lead[]> {
  const data = await request<{ leads: Lead[] }>("/api/leads");
  return data.leads || [];
}

export async function searchJobs(input: {
  file?: File;
  resumeText?: string;
  preferences: JobPreferences;
}): Promise<JobSearchResult> {
  const form = new FormData();
  if (input.file) form.append("resume", input.file);
  if (input.resumeText) form.append("resumeText", input.resumeText);
  form.append("roles", input.preferences.roles);
  form.append("location", input.preferences.location);
  form.append("remoteOnly", String(input.preferences.remoteOnly));
  form.append("includeWorldwide", String(input.preferences.includeWorldwide));
  form.append("seniority", input.preferences.seniority);
  form.append("keywords", input.preferences.keywords);
  const data = await request<{ result: JobSearchResult }>("/api/jobs/search", {
    method: "POST",
    body: form,
  });
  return data.result;
}

export async function prepareApplication(
  runId: string,
  jobId: string,
  regenerate = false,
): Promise<JobApplication> {
  const data = await request<{ application: JobApplication }>("/api/jobs/cover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, jobId, regenerate }),
  });
  return data.application;
}

export async function fetchApplications(): Promise<JobApplication[]> {
  const data = await request<{ applications: JobApplication[] }>("/api/applications");
  return data.applications || [];
}

export async function updateApplication(
  id: string,
  patch: { status?: ApplicationStatus; coverLetter?: string },
): Promise<JobApplication> {
  const data = await request<{ application: JobApplication }>(`/api/applications/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.application;
}

export async function fetchJobAlerts(): Promise<JobAlert[]> {
  const data = await request<{ alerts: JobAlert[] }>("/api/job-alerts");
  return data.alerts || [];
}

export async function createJobAlert(input: {
  runId: string;
  email?: string;
  intervalHours: number;
  minMatch: number;
  limit: number;
}): Promise<JobAlert> {
  const data = await request<{ alert: JobAlert }>("/api/job-alerts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.alert;
}

export async function updateJobAlert(
  id: string,
  patch: { active?: boolean; intervalHours?: number; minMatch?: number; limit?: number },
): Promise<JobAlert> {
  const data = await request<{ alert: JobAlert }>(`/api/job-alerts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.alert;
}

export async function deleteJobAlert(id: string): Promise<void> {
  await request(`/api/job-alerts/${id}`, { method: "DELETE" });
}

export async function runJobAlert(id: string): Promise<JobAlertRunResult> {
  return request<JobAlertRunResult>(`/api/job-alerts/${id}/run`, { method: "POST" });
}

export async function downloadJobAlertSheet(id: string, fallbackName = "job-matches.xlsx") {
  const headers = new Headers();
  const key = getStudioKey();
  if (key) headers.set("x-studio-key", key);
  const res = await fetch(`/api/job-alerts/${id}/sheet`, { headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).error || "Could not download the sheet.");
  }
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") || "";
  const name =
    disposition.match(/filename="?([^";]+)"?/i)?.[1]?.trim() || fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export async function submitLead(input: {
  slug: string;
  name: string;
  email: string;
  budget: string;
  message: string;
}): Promise<void> {
  await request("/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
