import type { ResumeBuildResponse, ResumeFit, TailoredResume } from "../shared/resume";
import type {
  EmailTemplate,
  Interview,
  ResumeVersion,
  SavedSearch,
} from "../shared/workspace";
import type {
  ApplicationOutreach,
  ApplicationStatus,
  JobAlert,
  JobAlertRunResult,
  JobApplication,
  JobPreferences,
  JobSearchResult,
  JobSourceStatus,
  ResumeRoleScan,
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

export type AuthUser = {
  id: string;
  username: string;
  email?: string;
  role: UserRole;
  twoFactorEnabled?: boolean;
};

export type AdminUser = {
  id: string;
  username: string;
  email?: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
  twoFactorEnabled?: boolean;
};

export async function fetchMe(): Promise<AuthUser> {
  const data = await request<{ user: AuthUser }>("/api/auth/me");
  return data.user;
}

export type LoginResult = {
  user?: AuthUser;
  twoFactorRequired?: boolean;
};

export async function login(
  username: string,
  password: string,
  code?: string,
): Promise<LoginResult> {
  return request<LoginResult>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, code }),
  });
}

export async function fetchTwoFactorStatus(): Promise<{ enabled: boolean }> {
  return request<{ enabled: boolean }>("/api/auth/2fa/status");
}

export async function setupTwoFactor(): Promise<{ secret: string; otpauth: string }> {
  return request<{ secret: string; otpauth: string }>("/api/auth/2fa/setup", {
    method: "POST",
  });
}

export async function enableTwoFactor(code: string): Promise<void> {
  await request<{ ok: boolean }>("/api/auth/2fa/enable", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

export async function disableTwoFactor(code: string): Promise<void> {
  await request<{ ok: boolean }>("/api/auth/2fa/disable", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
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
  email?: string;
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

export type GithubProject = {
  name: string;
  url: string;
  description: string;
  language: string;
  topics: string[];
  stars: number;
  updatedAt: string;
  score: number;
  reason: string;
  suggestedTech: string[];
  suggestedBullets: string[];
  best: boolean;
};

export async function downloadResumePdf(
  resume: TailoredResume,
  filename?: string,
  fit?: ResumeFit,
): Promise<void> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const key = getStudioKey();
  if (key) headers.set("x-studio-key", key);
  const res = await fetch("/api/resume/pdf", {
    method: "POST",
    headers,
    body: JSON.stringify({ resume, fit }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).error || `Could not create the PDF (${res.status}).`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") || "";
  const name =
    filename ||
    disposition.match(/filename="?([^";]+)"?/i)?.[1]?.trim() ||
    `${(resume.header.name || "resume").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-resume.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export async function fetchGithubProjects(input: {
  profile: string;
  jobDescription?: string;
  targetRole?: string;
}): Promise<{ username: string; profileUrl: string; projects: GithubProject[] }> {
  return request("/api/github/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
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
  latestProjectDescription?: string;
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
  if (input.latestProjectDescription) {
    form.append("latestProjectDescription", input.latestProjectDescription);
  }
  if (input.latestProjectLink) form.append("latestProjectLink", input.latestProjectLink);
  return request<ResumeBuildResponse>("/api/resume/build", {
    method: "POST",
    body: form,
  });
}

export async function scanResume(input: {
  file?: File;
  resumeText?: string;
}): Promise<ResumeRoleScan> {
  const form = new FormData();
  if (input.file) form.append("resume", input.file);
  if (input.resumeText) form.append("resumeText", input.resumeText);
  const data = await request<{ scan: ResumeRoleScan }>("/api/jobs/scan", {
    method: "POST",
    body: form,
  });
  return data.scan;
}

export async function searchJobs(input: {
  file?: File;
  resumeText?: string;
  preferences: JobPreferences;
  includeSeen?: boolean;
  onSource?: (source: JobSourceStatus) => void;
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
  form.append(
    "includeUnknownExperience",
    String(input.preferences.includeUnknownExperience !== false),
  );
  form.append("includeSeen", String(input.includeSeen === true));

  const headers = new Headers();
  const key = getStudioKey();
  if (key) headers.set("x-studio-key", key);
  const res = await fetch("/api/jobs/search/stream", {
    method: "POST",
    headers,
    body: form,
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.assign("/login");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as any).error || `Search failed (${res.status})`);
  }
  if (!res.body) throw new Error("Search stream is not available.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: JobSearchResult | null = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split = buffer.indexOf("\n\n");
    while (split >= 0) {
      const event = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const dataLine = event
        .split("\n")
        .find((line) => line.startsWith("data: "));
      if (dataLine) {
        const payload = JSON.parse(dataLine.slice(6));
        if (payload.type === "source") input.onSource?.(payload.source);
        else if (payload.type === "result") result = payload.result;
        else if (payload.type === "error") throw new Error(payload.error);
      }
      split = buffer.indexOf("\n\n");
    }
  }
  if (!result) throw new Error("Search ended without a result. Try again.");
  return result;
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

export async function sendOutreach(
  applicationId: string,
  input: { to: string; subject: string; body: string },
): Promise<{ outreach: ApplicationOutreach; application: JobApplication }> {
  return request(`/api/applications/${applicationId}/outreach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function markOutreachReplied(
  applicationId: string,
  outreachId: string,
): Promise<JobApplication> {
  const data = await request<{ application: JobApplication }>(
    `/api/applications/${applicationId}/outreach/${outreachId}/reply`,
    { method: "POST" },
  );
  return data.application;
}

export async function fetchSkills(): Promise<string[]> {
  const data = await request<{ skills: string[] }>("/api/skills");
  return data.skills || [];
}

export async function addSkill(skill: string): Promise<string[]> {
  const data = await request<{ skills: string[] }>("/api/skills", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ skill }),
  });
  return data.skills || [];
}

export async function removeSkill(skill: string): Promise<string[]> {
  const data = await request<{ skills: string[] }>("/api/skills", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ skill }),
  });
  return data.skills || [];
}

export async function fetchPreferences(): Promise<{ dailyTarget: number }> {
  const data = await request<{ preferences: { dailyTarget: number } }>(
    "/api/preferences",
  );
  return data.preferences;
}

export async function savePreferences(
  dailyTarget: number,
): Promise<{ dailyTarget: number }> {
  const data = await request<{ preferences: { dailyTarget: number } }>(
    "/api/preferences",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyTarget }),
    },
  );
  return data.preferences;
}

export type AnalyticsDay = { date: string; prepared: number; applied: number };

export type ApplicationAnalytics = {
  totals: {
    applications: number;
    prepared: number;
    applied: number;
    interview: number;
    offer: number;
    rejected: number;
    interviews: number;
    offers: number;
  };
  rates: { interview: number; offer: number; avgMatch: number };
  activity: AnalyticsDay[];
  sources: Array<{
    source: string;
    label: string;
    count: number;
    interviews: number;
    avgMatch: number;
  }>;
  companies: Array<{ company: string; count: number }>;
  outreach: {
    total: number;
    sent: number;
    failed: number;
    opened: number;
    replied: number;
    openRate: number;
    replyRate: number;
  };
  goal: {
    target: number;
    todayApplied: number;
    progress: number;
    metToday: boolean;
    streak: number;
    bestStreak: number;
  };
  excel: {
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
  searches: { runs: number; scanned: number; matched: number };
};

export async function fetchAnalytics(): Promise<ApplicationAnalytics> {
  const data = await request<{ analytics: ApplicationAnalytics }>("/api/analytics");
  return data.analytics;
}

export async function fetchInterviews(): Promise<Interview[]> {
  const data = await request<{ interviews: Interview[] }>("/api/interviews");
  return data.interviews || [];
}

export async function createInterview(input: {
  jobTitle: string;
  company: string;
  stage: string;
  scheduledAt: string;
  mode: string;
  notes: string;
  reminderEmail?: string;
  reminderAt?: string;
}): Promise<Interview> {
  const data = await request<{ interview: Interview }>("/api/interviews", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.interview;
}

export async function updateInterview(
  id: string,
  patch: Partial<Pick<Interview, "done" | "notes" | "scheduledAt" | "stage" | "mode">>,
): Promise<Interview> {
  const data = await request<{ interview: Interview }>(`/api/interviews/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.interview;
}

export async function deleteInterview(id: string): Promise<void> {
  await request(`/api/interviews/${id}`, { method: "DELETE" });
}

export async function downloadInterviewsCalendar(): Promise<void> {
  const headers = new Headers();
  const key = getStudioKey();
  if (key) headers.set("x-studio-key", key);
  const res = await fetch("/api/interviews/calendar.ics", { headers });
  if (!res.ok) throw new Error("Could not download the calendar.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "interviews.ics";
  link.click();
  URL.revokeObjectURL(url);
}

export async function fetchResumeVersions(): Promise<ResumeVersion[]> {
  const data = await request<{ versions: ResumeVersion[] }>("/api/resume-versions");
  return data.versions || [];
}

export async function saveResumeVersion(
  name: string,
  resume: TailoredResume,
): Promise<ResumeVersion> {
  const data = await request<{ version: ResumeVersion }>("/api/resume-versions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, resume }),
  });
  return data.version;
}

export async function deleteResumeVersion(id: string): Promise<void> {
  await request(`/api/resume-versions/${id}`, { method: "DELETE" });
}

export async function fetchSavedSearches(): Promise<SavedSearch[]> {
  const data = await request<{ searches: SavedSearch[] }>("/api/saved-searches");
  return data.searches || [];
}

export async function saveSavedSearch(input: {
  name: string;
  file?: File;
  resumeText?: string;
  preferences: JobPreferences;
}): Promise<SavedSearch> {
  const form = new FormData();
  form.append("name", input.name);
  if (input.file) form.append("resume", input.file);
  if (input.resumeText) form.append("resumeText", input.resumeText);
  form.append("roles", input.preferences.roles);
  form.append("location", input.preferences.location);
  form.append("remoteOnly", String(input.preferences.remoteOnly));
  form.append("includeWorldwide", String(input.preferences.includeWorldwide));
  form.append("seniority", input.preferences.seniority);
  form.append("keywords", input.preferences.keywords);
  form.append("internshipsOnly", String(Boolean(input.preferences.internshipsOnly)));
  const data = await request<{ search: SavedSearch }>("/api/saved-searches", {
    method: "POST",
    body: form,
  });
  return data.search;
}

export async function deleteSavedSearch(id: string): Promise<void> {
  await request(`/api/saved-searches/${id}`, { method: "DELETE" });
}

export async function runSavedSearch(id: string): Promise<JobSearchResult> {
  const data = await request<{ result: JobSearchResult }>(
    `/api/saved-searches/${id}/run`,
    { method: "POST" },
  );
  return data.result;
}

export async function fetchEmailTemplates(): Promise<EmailTemplate[]> {
  const data = await request<{ templates: EmailTemplate[] }>("/api/email-templates");
  return data.templates || [];
}

export async function createEmailTemplate(input: {
  name: string;
  subject: string;
  body: string;
}): Promise<EmailTemplate> {
  const data = await request<{ template: EmailTemplate }>("/api/email-templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.template;
}

export async function updateEmailTemplate(
  id: string,
  input: { name?: string; subject?: string; body?: string },
): Promise<EmailTemplate> {
  const data = await request<{ template: EmailTemplate }>(
    `/api/email-templates/${id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return data.template;
}

export async function deleteEmailTemplate(id: string): Promise<void> {
  await request(`/api/email-templates/${id}`, { method: "DELETE" });
}

export type LazeeStatus = {
  connected: boolean;
  expiresAt: string | null;
  scope: string | null;
  mcpUrl: string;
};

export async function fetchLazeeStatus(): Promise<LazeeStatus> {
  return request<LazeeStatus>("/api/lazee/status");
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
