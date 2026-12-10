export type JobSourceName =
  | "remotive"
  | "arbeitnow"
  | "himalayas"
  | "remoteok"
  | "jobicy"
  | "weworkremotely"
  | "workingnomads"
  | "jsearch"
  | "serpapi"
  | "naukri"
  | "linkedin"
  | "linkedin-browser"
  | "jobspy"
  | "lazee"
  | "careerjet"
  | "indeed"
  | "theirstack"
  | "hirebase";

export type Job = {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  salary: string;
  description: string;
  url: string;
  source: JobSourceName;
  sourceLabel: string;
  sourceUrl: string;
  postedAt: string | null;
  tags: string[];
  /** Seniority inferred by the job source, when it provides one. */
  level?: "junior" | "mid" | "senior" | "lead";
  /** Human-readable experience requirement, e.g. "8-11 Yrs". */
  experience?: string;
  experienceMin?: number | null;
  experienceMax?: number | null;
  /** Full location restrictions, before display truncation. */
  locationRestrictions: string[];
};

export type JobSourceStatus = {
  source: JobSourceName;
  label: string;
  count: number;
  ok: boolean;
  error?: string;
};

export type JobProfile = {
  name: string;
  email?: string;
  headline: string;
  focus: string;
  focusLabel: string;
  location: string;
  skills: string[];
  roles: string[];
  years: number;
  seniority: "junior" | "mid" | "senior" | "lead";
  summary: string;
};

/** Resume-derived role suggestions. The user decides whether to add them. */
export type ResumeRoleScan = {
  name: string;
  headline: string;
  location: string;
  focusLabel: string;
  years: number;
  seniority: JobProfile["seniority"];
  roles: string[];
};

export type JobPreferences = {
  roles: string;
  location: string;
  remoteOnly: boolean;
  includeWorldwide: boolean;
  seniority: "auto" | "junior" | "mid" | "senior" | "lead";
  keywords: string;
  internshipsOnly?: boolean;
  /** Junior searches include roles that do not state experience. */
  includeUnknownExperience?: boolean;
};

export type MatchedJob = Job & {
  match: number;
  matchedSkills: string[];
  missing: string[];
  reasons: string[];
};

export type JobSearchResult = {
  runId: string;
  createdAt: string;
  profile: JobProfile;
  preferences: JobPreferences;
  jobs: MatchedJob[];
  sources: JobSourceStatus[];
  scanned: number;
  durationMs: number;
  seenHidden?: number;
};

export type ApplicationStatus =
  | "prepared"
  | "applied"
  | "interview"
  | "rejected"
  | "offer";

export const APPLICATION_STATUSES: ApplicationStatus[] = [
  "prepared",
  "applied",
  "interview",
  "rejected",
  "offer",
];

export type OutreachStatus = "sent" | "failed";

export type ApplicationOutreach = {
  id: string;
  to: string;
  from?: string;
  subject: string;
  body: string;
  channel: "smtp" | "resend";
  status: OutreachStatus;
  error?: string;
  sentAt: string;
  token?: string;
  openedAt?: string;
  openCount?: number;
  repliedAt?: string;
};

export type JobApplication = {
  id: string;
  runId: string;
  owner?: string;
  job: Job;
  match: number;
  matchedSkills: string[];
  coverLetter: string;
  highlights: string[];
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  appliedAt?: string;
  outreach?: ApplicationOutreach[];
};

export type JobRun = {
  id: string;
  createdAt: string;
  owner?: string;
  resumeText: string;
  profile: JobProfile;
  preferences: JobPreferences;
  jobs: MatchedJob[];
  sources: JobSourceStatus[];
  scanned: number;
  durationMs: number;
};

export type JobAlertStatus = "sent" | "saved" | "empty" | "failed";

/** A scheduled job digest. The resume itself stays server-side. */
export type JobAlert = {
  id: string;
  email: string;
  candidateName: string;
  intervalHours: number;
  minMatch: number;
  limit: number;
  active: boolean;
  /** Local hour (0–23) when the digest window opens. */
  sendWindowStart: number;
  /** Local hour (0–24) when the window closes; end is exclusive. */
  sendWindowEnd: number;
  timezone: string;
  createdAt: string;
  lastRunAt?: string;
  nextRunAt: string;
  lastStatus?: JobAlertStatus;
  lastError?: string;
  totalRuns: number;
  sentCount: number;
  lastNew: number;
  hasSheet: boolean;
  preferences: JobPreferences;
  profile: JobProfile;
};

export type JobAlertRunResult = {
  alert: JobAlert;
  newJobs: number;
  totalMatches: number;
  message: string;
};

