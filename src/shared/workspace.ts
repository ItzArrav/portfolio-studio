import type { JobPreferences } from "./jobs";
import type { TailoredResume } from "./resume";

export const INTERVIEW_STAGES = [
  "screen",
  "technical",
  "manager",
  "hr",
  "final",
  "offer",
] as const;
export type InterviewStage = (typeof INTERVIEW_STAGES)[number];

export const INTERVIEW_MODES = ["video", "phone", "onsite"] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];

export type Interview = {
  id: string;
  owner?: string;
  applicationId?: string;
  jobTitle: string;
  company: string;
  stage: InterviewStage;
  scheduledAt: string;
  mode: InterviewMode;
  notes: string;
  reminderEmail?: string;
  reminderAt?: string;
  reminderSentAt?: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ResumeVersion = {
  id: string;
  owner?: string;
  name: string;
  targetRole: string;
  company: string;
  resume: TailoredResume;
  createdAt: string;
  updatedAt: string;
};

export type SavedSearch = {
  id: string;
  owner?: string;
  name: string;
  preferences: JobPreferences;
  resumeText?: string;
  lastRunAt?: string;
  createdAt: string;
};

export type EmailTemplate = {
  id: string;
  owner?: string;
  name: string;
  subject: string;
  body: string;
  createdAt: string;
  updatedAt: string;
};
