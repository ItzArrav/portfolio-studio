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
  coreSkills: z.array(z.string().trim().min(1).max(80)).max(80).default([]),
  experience: z
    .array(
      z.object({
        company: z.string().trim().max(160).default(""),
        role: z.string().trim().max(160).default(""),
        period: z.string().trim().max(80).default(""),
        location: z.string().trim().max(120).default(""),
        bullets: z.array(bulletSchema).max(20).default([]),
      }),
    )
    .max(20)
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().trim().max(160).default(""),
        description: z.string().trim().max(400).default(""),
        tech: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
        bullets: z.array(bulletSchema).max(20).default([]),
        link: z.string().trim().max(500).default(""),
      }),
    )
    .max(20)
    .default([]),
  education: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  certifications: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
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

export type ResumeFit = {
  body: number;
  section: number;
  roleGap: number;
  bulletGap: number;
  line: number;
  heading: number;
};

export type SkillGroup = { label: string; skills: string[] };

const SKILL_GROUPS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: "Languages",
    pattern:
      /^(?:python|javascript|typescript|java|go|golang|c\+\+|c#|\.net|ruby|rust|php|sql|bash|shell|powershell|html|css|fastapi|flask|django|spring|express|nestjs|graphql|rest|three\.js)$/i,
  },
  {
    label: "Cloud & DevOps",
    pattern:
      /^(?:aws|azure|gcp|docker|kubernetes|terraform|ansible|ci\/cd|jenkins|github actions|gitlab ci|linux|playwright|git|kafka|rabbitmq|serverless|microservices|kubectl|helm)$/i,
  },
  {
    label: "AI/LLM",
    pattern:
      /^(?:langchain|langgraph|llm|rag|openai|anthropic|hugging face|pytorch|tensorflow|pandas|numpy|scikit-learn|mlops|generative ai|prompt engineering|embeddings)$/i,
  },
  {
    label: "Monitoring",
    pattern:
      /^(?:prometheus|grafana|datadog|opentelemetry|solarwinds|observability|splunk|elk|cloudwatch)$/i,
  },
  {
    label: "Databases",
    pattern:
      /^(?:postgresql|mysql|mongodb|redis|snowflake|bigquery|spark|databricks|dynamodb|oracle|sqlite|elasticsearch)$/i,
  },
];

/** Group every skill exactly once, preserving the original relevance order. */
export function groupSkills(skills: string[]): SkillGroup[] {
  const groups = new Map<string, string[]>();
  for (const { label } of SKILL_GROUPS) groups.set(label, []);
  groups.set("Other", []);
  for (const raw of skills) {
    const skill = String(raw || "").trim();
    if (!skill) continue;
    const group =
      SKILL_GROUPS.find((entry) => entry.pattern.test(skill))?.label || "Other";
    const list = groups.get(group)!;
    if (!list.some((entry) => entry.toLowerCase() === skill.toLowerCase())) {
      list.push(skill);
    }
  }
  return [...groups.entries()]
    .filter(([, values]) => values.length > 0)
    .map(([label, values]) => ({ label, skills: values }));
}
