import { z } from "zod";

const bulletSchema = z.string().trim().min(1).max(600);
const linkSchema = z.object({
  label: z.string().trim().max(40).default(""),
  url: z.string().trim().max(500).default(""),
});

export const tailoredResumeSchema = z.object({
  target: z
    .object({
      role: z.string().trim().max(120).default(""),
      company: z.string().trim().max(120).default(""),
      location: z.string().trim().max(120).default(""),
      matchScore: z.number().min(0).max(100).default(0),
      atsScore: z.number().min(0).max(100).default(0),
    })
    .default({ role: "", company: "", location: "", matchScore: 0, atsScore: 0 }),
  header: z
    .object({
      name: z.string().trim().max(120).default("Your Name"),
      email: z.string().trim().max(160).default(""),
      phone: z.string().trim().max(60).default(""),
      location: z.string().trim().max(120).default(""),
      links: z.array(linkSchema).max(6).default([]),
    })
    .default({ name: "Your Name", email: "", phone: "", location: "", links: [] }),
  headline: z.string().trim().max(180).default(""),
  summary: z.string().trim().max(1200).default(""),
  coreSkills: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  experience: z
    .array(
      z.object({
        company: z.string().trim().max(160).default(""),
        role: z.string().trim().max(160).default(""),
        period: z.string().trim().max(80).default(""),
        location: z.string().trim().max(120).default(""),
        bullets: z.array(bulletSchema).max(8).default([]),
      }),
    )
    .max(12)
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().trim().max(160).default(""),
        tech: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
        bullets: z.array(bulletSchema).max(6).default([]),
        link: z.string().trim().max(500).default(""),
      }),
    )
    .max(8)
    .default([]),
  education: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
  certifications: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  changes: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  matchedKeywords: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  missingKeywords: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
});

export type TailoredResumeData = z.infer<typeof tailoredResumeSchema>;

export type TailoredResume = TailoredResumeData & {
  plainText: string;
};

export type ResumeBuildResponse = {
  resume: TailoredResume;
  meta: {
    seconds: number;
    llm: boolean;
    sourceWords: number;
    jdKeywords: number;
  };
};
