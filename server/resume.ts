import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  chatModel,
  resumeModel,
  cleanText,
  extractExperienceFromText,
  hasLlm,
  heuristicProfile,
} from "./rag.js";
import { geminiJson, hasGemini } from "./gemini.js";
import {
  tailoredResumeSchema,
  type ResumeBuildResponse,
  type TailoredResume,
  type TailoredResumeData,
} from "../src/shared/resume.js";

const JD_KEYWORDS = [
  "JavaScript", "TypeScript", "React", "Next.js", "Vue", "Angular", "Node.js",
  "Python", "Go", "Java", "C#", ".NET", "PHP", "Ruby", "Rust", "SQL",
  "PostgreSQL", "MySQL", "MongoDB", "Redis", "GraphQL", "REST", "gRPC",
  "AWS", "GCP", "Azure", "Docker", "Kubernetes", "Terraform", "Ansible",
  "CI/CD", "GitHub Actions", "Jenkins", "GitLab CI", "Linux", "Bash",
  "Shell", "PowerShell", "SolarWinds", "kubectl", "Helm",
  "LangChain", "LangGraph", "LLM", "RAG", "OpenAI", "Anthropic", "Hugging Face",
  "PyTorch", "TensorFlow", "Pandas", "NumPy", "scikit-learn", "MLOps",
  "FastAPI", "Flask", "Django", "Spring Boot", "Express", "NestJS",
  "Kafka", "RabbitMQ", "Airflow", "dbt", "Snowflake", "BigQuery", "Spark",
  "Databricks", "Prometheus", "Grafana", "Datadog", "OpenTelemetry",
  "Three.js", "WebGL", "Tailwind", "CSS", "HTML", "Figma", "Storybook",
  "React Native", "Flutter", "Swift", "Kotlin", "Android", "iOS",
  "Jest", "Playwright", "Cypress", "Vitest", "TDD", "Agile", "Scrum",
  "Microservices", "Serverless", "Observability", "Security", "SOC 2",
  "ISO 27001", "OWASP", "Zero Trust", "Networking", "Load Balancing",
  "Stripe", "Twilio", "SendGrid", "Supabase", "Firebase", "Prisma",
];

const RESUME_JSON_SHAPE = `{
  "target": {"role": "", "company": "", "location": ""},
  "header": {"name": "", "email": "", "phone": "", "location": "", "links": [{"label": "GitHub", "url": "https://..."}]},
  "headline": "",
  "summary": "",
  "coreSkills": ["", ""],
  "experience": [{"company": "", "role": "", "period": "", "location": "", "bullets": [""]}],
  "projects": [{"name": "", "description": "", "tech": [""], "bullets": [""], "link": ""}],
  "education": [""],
  "certifications": [""],
  "changes": [""]
}`;

const RESUME_SYSTEM_PROMPT = `You are a senior ATS resume writer. Tailor one candidate's existing resume to one job description.

NON-NEGOTIABLE TRUTH RULES
- Use only facts from BASE_RESUME and LATEST_PROJECT. Never invent employers, job titles, dates, degrees, certifications, metrics, clients, project names or technologies.
- Do not add a skill or tool unless it appears in BASE_RESUME or LATEST_PROJECT.
- Keep every real role, education entry, project, bullet and skill from BASE_RESUME. You may reorder and reword bullets, but never delete one.
- If the job asks for something the candidate does not have, do not put it in the resume. Put it in the job-gap list only when asked by the server.
- LATEST_PROJECT is candidate-provided truth. Include it as a project when it has a name.
- Keep contact details, dates and company names exactly as provided.

TAILORING
- Rewrite the headline and summary for the target role, using only evidence from the base resume.
- Put every true skill from BASE_RESUME in coreSkills, ordered by JD relevance. Do not cap or omit skills.
- Rewrite every experience bullet to match the job's language where the underlying fact is true. Start bullets with strong verbs and preserve real numbers.
- Keep every project and every project bullet. Add the latest project first. For each project, write 3–4 bullets (4 for the two most JD-relevant projects, 3 for the rest). Each bullet must state what was built, how it was built (tools/approach), and the concrete outcome or scope. Never invent metrics, users, scale or features; if there is no number, state the concrete result.
- Add a one-line project description: what it is and who it is for. Do not repeat a bullet as the description.
- Project tech must list every tool named in the project or its bullets, ordered by JD relevance.
- Do not shorten content to fit one page. The server measures and fits the page.
- changes: 3-6 short, concrete notes describing what you changed and why.
- Never use generic filler: passionate, dynamic, results-driven, detail-oriented, team player, hard-working, innovative, cutting-edge, synergy, leverage, empower, seamlessly, robust, elevate, unlock, transform, crafting, spearheaded, visionary.
- Prefer the candidate's original bullet wording and real numbers. Do not replace a concrete outcome with an adjective.
- Keep the fixed section order: header, summary, core skills, experience, projects, education, certifications. Never rename, merge or reorder sections.
- Output plain text only. No markdown fences.

Return ONLY valid JSON matching this exact shape:
${RESUME_JSON_SHAPE}`;

// Phrases that make a resume sound like generic AI copy. When detected, the
// original resume evidence is kept instead.
const SLOP_RE =
  /\b(passionate|dynamic|results[\s-]+driven|detail[\s-]+oriented|team\s+player|hard[\s-]+working|go[- ]getter|self[- ]starter|synergy|leverage|cutting[\s-]+edge|innovative|seamless(ly)?|robust|proven\s+(track\s+record|record|ability)|spearheaded|orchestrated|holistic|best[\s-]+in[\s-]+class|world[\s-]+class|game[\s-]+changing|revolutionary|empower|transform(ative)?|elevate|unlock|crafting|visionary|disruptive)\b/i;

export type ResumeBuildInput = {
  resumeText: string;
  jobDescription: string;
  targetRole?: string;
  company?: string;
  latestProjectName?: string;
  latestProjectTech?: string;
  latestProjectDetails?: string;
  latestProjectDescription?: string;
  latestProjectLink?: string;
};

function parseJsonObject(raw: string): unknown {
  let s = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Model did not return JSON");
  s = s.slice(start, end + 1);
  return JSON.parse(s);
}

function hasTerm(text: string, term: string) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
}

function unique(values: string[]) {
  const seen = new Set<string>();
  return values
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function splitList(value: string, max = 20) {
  return unique(
    value
      .split(/[,;\n|•]+/)
      .map((entry) => entry.trim().replace(/[.,;:]+$/, ""))
      .filter(Boolean),
  ).slice(0, max);
}

export function extractJdKeywords(jobDescription: string) {
  return JD_KEYWORDS.filter((term) => hasTerm(jobDescription, term)).slice(0, 40);
}

function projectFromInput(input: ResumeBuildInput) {
  const name = input.latestProjectName?.trim().slice(0, 160) || "";
  if (!name) return null;
  const tech = splitList(input.latestProjectTech || "", 20);
  const details = cleanText(input.latestProjectDetails || "")
    .split(/\n+/)
    .map((line) => line.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);
  const link = input.latestProjectLink?.trim().slice(0, 500) || "";
  return {
    name,
    description: input.latestProjectDescription?.trim() || details[0] || "",
    tech,
    bullets: details.length ? details : [`Built ${name}.`],
    link: /^https?:\/\//i.test(link) ? link : "",
  };
}

function cleanSummary(value: string, name = "", location = "") {
  let summary = value
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, " ")
    .replace(/\b(linkedin|github|portfolio)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*[|·]\s*/g, " | ")
    .trim();

  summary = summary
    .split("|")
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      if (name && part.toLowerCase().startsWith(name.toLowerCase())) return false;
      if (location && part.toLowerCase() === location.toLowerCase()) return false;
      return true;
    })
    .join(" ")
    .replace(/^[\s|·,;:-]+/, "")
    .replace(/\s+/g, " ")
    .trim();

  return summary.slice(0, 800);
}

const TITLE_WORD_RE =
  /\b(engineer|developer|consultant|specialist|analyst|manager|architect|designer|scientist|intern|associate|director|administrator|coordinator|lead)\b/i;

/** Infer the target role/company from the JD when the user leaves them blank. */
function inferTargetFromJd(jobDescription: string): { role: string; company: string } {
  const text = cleanText(jobDescription);
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);

  let role = "";
  for (const raw of lines.slice(0, 45)) {
    const line = raw
      .replace(/^(?:job\s*title|role|position|title)\s*[:\-–]\s*/i, "")
      .trim();
    if (line.length < 3 || line.length > 90) continue;
    if (!TITLE_WORD_RE.test(line)) continue;
    if (
      /^(about|we|our|the role|responsibilities|requirements|preferred|education|experience|what|why|who|location|salary|job description)\b/i.test(
        line,
      )
    ) {
      continue;
    }
    if (/[.!?]$/.test(line) && line.split(/\s+/).length > 8) continue;
    role = line
      .replace(/\s*\|\s*(?:full[- ]time|part[- ]time|contract|remote|hybrid).*$/i, "")
      .trim();
    break;
  }

  let company = "";
  const firstLine = lines[0] || "";
  const pipeCompany = firstLine.split(/\s*\|\s*/)[0]?.trim() || "";
  if (pipeCompany && pipeCompany.length <= 60 && !TITLE_WORD_RE.test(pipeCompany)) {
    company = pipeCompany;
  }
  if (!company) {
    const about = text.match(
      /\bAbout\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\b/,
    );
    if (about) company = about[1].replace(/[.,]$/, "");
  }

  return { role, company };
}

function periodWeight(period: string): number {
  if (/present|current|now/i.test(period)) return 999_999;
  const years = period.match(/(?:19|20)\d{2}/g);
  return years ? Number(years[years.length - 1]) : 0;
}

/** Put bullets that speak to the job description first, preserving the rest. */
function rankBullets(bullets: string[], jdTerms: string[]): string[] {
  return bullets
    .map((bullet, index) => ({
      bullet,
      index,
      score: jdTerms.filter((term) => hasTerm(bullet, term)).length,
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.bullet);
}

function fallbackResume(
  input: ResumeBuildInput,
  matched: string[],
  missing: string[],
): TailoredResumeData {
  const base = cleanText(input.resumeText);
  const profile = heuristicProfile(base);
  const latest = projectFromInput(input);
  const phone = base.match(/\(?\+?\d[\d\s().-]{7,}\d/)?.[0]?.trim() || "";
  const jdTerms = extractJdKeywords(input.jobDescription);
  const skillScore = (skill: string) =>
    jdTerms.filter(
      (term) => hasTerm(term, skill) || hasTerm(skill, term),
    ).length;
  const coreSkills = unique([
    ...(latest?.tech || []),
    ...profile.skills.primary,
    ...profile.skills.secondary,
  ]).sort((a, b) => skillScore(b) - skillScore(a));
  const educationLines = sectionBody(base, /^EDUCATION\b/i)
    .filter(
      (line) =>
        Boolean(line) &&
        !/^[-•*·]/.test(line) &&
        !/^(TECHNICAL SKILLS|CERTIFICATIONS?|PROJECTS?|EXPERIENCE)\b/i.test(line),
    )
    .map((line) => line.trim());
  const education =
    educationLines.length >= 2 &&
    /(?:19|20)\d{2}/.test(educationLines[0]) &&
    /(?:university|institute|college|school)/i.test(educationLines[1])
      ? [`${educationLines[0]} — ${educationLines[1]}`, ...educationLines.slice(2)]
      : educationLines;
  const certifications = sectionBody(base, /^CERTIFICATIONS?\b/i)
    .filter((line) => Boolean(line) && !/^[-•*·]/.test(line))
    .slice(0, 10);

  const parsedExperience = extractExperienceFromText(base, [
    ...profile.skills.primary,
    ...profile.skills.secondary,
  ]);
  const sourceExperience = parsedExperience.length
    ? parsedExperience
    : profile.experience;
  const experience = sourceExperience
    .slice()
    .sort((a, b) => periodWeight(b.period) - periodWeight(a.period))
    .map((entry) => ({
      company: entry.company,
      role: entry.role,
      period: entry.period,
      location: entry.location,
      bullets: rankBullets(
        (entry.highlights.length ? entry.highlights : [entry.summary]).filter(Boolean),
        jdTerms,
      ),
    }));

  const projects = [
    ...(latest ? [latest] : []),
    ...profile.projects.map((project) => {
      const bullets = [project.description].filter(Boolean);
      const tech = enrichProjectTech({ ...project, bullets }, matched);
      const description =
        project.description ||
        `${project.name} project${tech.length ? ` using ${tech.join(", ")}` : ""}.`;
      return {
        name: project.name,
        description,
        tech,
        bullets: ensureProjectBullets(project.name, bullets, description, tech),
        link: project.link,
      };
    }),
  ];

  const role = input.targetRole?.trim() || profile.identity.headline;
  const company = input.company?.trim();
  const targetLine = [role, company].filter(Boolean).join(" at ");

  const startYears = experience.flatMap((entry) =>
    (entry.period.match(/(?:19|20)\d{2}/g) || []).map(Number),
  );
  const since = startYears.length ? Math.min(...startYears) : 0;
  const recent = experience[0];
  const earlier = unique(
    experience.slice(1).map((entry) => entry.company).filter(Boolean),
  ).slice(0, 2);
  const summaryParts = [
    recent
      ? `${recent.role}${recent.company ? ` at ${recent.company}` : ""}${
          since ? `, building software since ${since}` : ""
        }.`
      : profile.identity.headline,
    earlier.length ? `Previously at ${earlier.join(" and ")}.` : "",
    coreSkills.length ? `Works with ${coreSkills.slice(0, 6).join(", ")}.` : "",
    role ? `Targeting ${role}${company ? ` at ${company}` : ""}.` : "",
    latest
      ? `Recent project: ${latest.name}${
          latest.tech.length ? ` (${latest.tech.slice(0, 4).join(", ")})` : ""
        }.`
      : "",
  ].filter(Boolean);
  const summary = summaryParts.join(" ").slice(0, 900);

  return tailoredResumeSchema.parse({
    target: {
      role,
      company,
      location: profile.identity.location,
      matchScore: 0,
      atsScore: 0,
    },
    header: {
      name: profile.identity.name,
      email: profile.identity.email,
      phone,
      location: profile.identity.location,
      links: profile.identity.links,
    },
    headline: targetLine || profile.identity.headline,
    summary,
    coreSkills,
    experience,
    projects,
    education: education.length
      ? education
      : profile.education.map(
          (entry) =>
            `${entry.degree} — ${entry.school}${entry.period ? ` (${entry.period})` : ""}`,
        ),
    certifications: certifications.length
      ? certifications
      : profile.certifications,
    changes: [
      "Reordered skills around the job description.",
      "Kept every role, date and company from the base resume.",
      input.latestProjectName
        ? "Added the latest project using the details you provided."
        : "Project section limited to real projects from the base resume.",
      "Left missing job requirements out of the resume instead of inventing them.",
    ],
    matchedKeywords: matched,
    missingKeywords: missing,
  });
}

async function generateResumeWithLlm(
  input: ResumeBuildInput,
): Promise<TailoredResumeData | null> {
  if (!hasLlm()) return null;
  const latest = [
    input.latestProjectName?.trim()
      ? `Name: ${input.latestProjectName.trim()}`
      : "",
    input.latestProjectTech?.trim()
      ? `Tech: ${input.latestProjectTech.trim()}`
      : "",
    input.latestProjectDetails?.trim()
      ? `Details: ${input.latestProjectDetails.trim()}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const human = `TARGET ROLE (optional): ${input.targetRole?.trim() || "Infer from the job description"}
TARGET COMPANY (optional): ${input.company?.trim() || "Infer from the job description"}

JOB DESCRIPTION:
<job_description>
${cleanText(input.jobDescription).slice(0, 14_000)}
</job_description>

BASE RESUME:
<base_resume>
${cleanText(input.resumeText).slice(0, 28_000)}
</base_resume>

LATEST PROJECT (candidate-provided, may be empty):
<latest_project>
${latest || "None provided."}
</latest_project>

Return the tailored resume JSON now.`;

  type Candidate = { label: string; run: () => Promise<unknown> };
  const invoke = async (model: ReturnType<typeof chatModel>) => {
    const res = await model.invoke([
      new SystemMessage(RESUME_SYSTEM_PROMPT),
      new HumanMessage(human),
    ]);
    const content =
      typeof res.content === "string"
        ? res.content
        : Array.isArray(res.content)
          ? res.content
              .map((part: any) =>
                typeof part === "string" ? part : part.text || "",
              )
              .join("")
          : String(res.content);
    return parseJsonObject(content);
  };

  const candidates: Candidate[] = [];
  if (hasGemini()) {
    candidates.push({
      label: "Gemini direct",
      run: () => geminiJson(RESUME_SYSTEM_PROMPT, human),
    });
  }
  candidates.push({
    label: "Gemini OpenRouter",
    run: () => invoke(resumeModel(0.2)),
  });
  candidates.push({
    label: "GPT fallback",
    run: () => invoke(chatModel(0.2)),
  });

  for (const candidate of candidates) {
    try {
      const parsed = tailoredResumeSchema.parse(await candidate.run());
      if (candidate.label !== "Gemini direct") {
        console.warn(`[resume] using ${candidate.label}`);
      }
      return parsed;
    } catch (error) {
      console.warn(
        `[resume] ${candidate.label} generation failed:`,
        (error as Error).message,
      );
    }
  }
  return null;
}

function sectionBody(text: string, heading: RegExp) {
  const lines = text.split("\n").map((line) => line.trim());
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const stop =
    /^(SKILLS|TECHNICAL SKILLS|CORE SKILLS|EDUCATION|CERTIFICATIONS?|EXPERIENCE|PROJECTS|SUMMARY|LANGUAGES|INTERESTS|ACHIEVEMENTS)\b/i;
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (stop.test(line)) break;
    body.push(line);
  }
  return body;
}

function parseProjectSection(text: string) {
  const body = sectionBody(text, /^PROJECTS?\b/i);
  const projects: Array<{ name: string; description: string; tech: string[]; bullets: string[]; link: string }> = [];
  let current: { name: string; description: string; tech: string[]; bullets: string[]; link: string } | null = null;
  let afterBlank = true;

  for (const raw of body) {
    const line = raw.trim();
    if (!line) {
      afterBlank = true;
      continue;
    }

    if (/^https?:\/\//i.test(line)) {
      if (current) current.link = line.replace(/[).,;]+$/, "");
      continue;
    }
    if (/^Tech(?:nologies)?\s*:/i.test(line)) {
      if (current) current.tech = splitList(line.replace(/^Tech(?:nologies)?\s*:/i, ""), 20);
      continue;
    }

    const bullet = line.match(/^[-•*·▪‣]\s*(.+)$/);
    const content = bullet ? bullet[1].trim() : line;
    afterBlank = false;
    const dashParts = content.split(/\s+[—–-]\s+/, 2);
    const hasSeparator =
      dashParts.length === 2 &&
      dashParts[0].trim().length > 0 &&
      dashParts[0].trim().length <= 70;
    const looksLikeTitle =
      hasSeparator ||
      (!bullet &&
        afterBlank &&
        content.length <= 90 &&
        !/[.!?]$/.test(content) &&
        !/^tech(?:nologies)?\b/i.test(content));

    if (!current || looksLikeTitle) {
      const name = dashParts[0].trim();
      if (name && name.length <= 110) {
        current = {
          name,
          description: "",
          tech: [],
          bullets: dashParts[1] ? [dashParts[1].trim()] : [],
          link: "",
        };
        projects.push(current);
        const url = content.match(/https?:\/\/[^\s)]+/i)?.[0];
        if (url) {
          current.link = url.replace(/[).,;]+$/, "");
          current.bullets = current.bullets
            .map((entry) => entry.replace(url, "").trim())
            .filter(Boolean);
        }
      }
      continue;
    }

    if (current) {
      const url = content.match(/https?:\/\/[^\s)]+/i)?.[0];
      if (url) {
        current.link = url.replace(/[).,;]+$/, "");
        current.bullets.push(content.replace(url, "").trim());
      } else {
        const last = current.bullets[current.bullets.length - 1] || "";
        const isContinuation =
          Boolean(last) && !/[.!?]$/.test(last) && /^[a-z0-9(]/.test(content);
        if (isContinuation) {
          current.bullets[current.bullets.length - 1] = `${last} ${content}`;
        } else {
          current.bullets.push(content);
        }
      }
    }
  }

  for (const project of projects) {
    const haystack = `${project.name} ${project.bullets.join(" ")}`;
    project.tech = unique([
      ...project.tech,
      ...JD_KEYWORDS.filter((term) => hasTerm(haystack, term)),
    ]);
  }

  return projects;
}

function repairExperience(
  resume: TailoredResumeData,
  text: string,
): { roles: TailoredResumeData["experience"]; removed: boolean } {
  const sectionWords = new Set([
    "experience",
    "education",
    "projects",
    "skills",
    "certifications",
    "summary",
    "independent",
  ]);
  const lines = text.split("\n").map((line) => line.trim());
  const key = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  let removed = false;
  const roles: TailoredResumeData["experience"] = [];

  for (const role of resume.experience) {
    let company = role.company.trim();
    let title = role.role.trim();
    let period = role.period.trim();
    let location = role.location.trim();

    if (sectionWords.has(company.toLowerCase()) && /\s+[—–-]\s+/.test(title)) {
      const parts = title.split(/\s+[—–-]\s+/, 2);
      company = parts[0].trim();
      title = parts[1].trim();
    }

    if (!company && !title) {
      removed = true;
      continue;
    }
    if (sectionWords.has(company.toLowerCase()) && !/\s+[—–-]\s+/.test(title)) {
      removed = true;
      continue;
    }
    if (!company) company = "Independent";
    if (!title) title = role.role || "Engineer";

    const companyIndex = lines.findIndex((line) =>
      key(line).includes(key(company)),
    );
    if (companyIndex >= 0) {
      for (
        let i = companyIndex + 1;
        i < Math.min(companyIndex + 4, lines.length);
        i += 1
      ) {
        if (/(19|20)\d{2}|present|current/i.test(lines[i])) {
          const [datePart, ...rest] = lines[i].split("·");
          if (!/(19|20)\d{2}|present|current/i.test(period)) {
            period = datePart.trim();
          }
          if (!location) location = rest.join("·").trim();
          break;
        }
      }
    }

    // Keep roles even when the base resume uses an unusual date format; losing
    // real employment history is worse than showing an empty period.
    if (!/(19|20)\d{2}|present|current/i.test(period)) {
      removed = true;
    }

    roles.push({
      company,
      role: title,
      period,
      location,
      bullets: role.bullets,
    });
  }

  return { roles, removed };
}

function enrichProjectTech(
  project: { name: string; tech: string[]; bullets: string[] },
  terms: string[],
): string[] {
  const text = `${project.name} ${project.tech.join(" ")} ${project.bullets.join(" ")}`;
  const detected = JD_KEYWORDS.filter((term) => hasTerm(text, term));
  return unique([...project.tech, ...detected]).sort((a, b) => {
    const ai = terms.findIndex((term) => hasTerm(a, term));
    const bi = terms.findIndex((term) => hasTerm(b, term));
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
  });
}

function textOverlap(a: string, b: string): number {
  const words = (value: string) =>
    new Set(
      (value.toLowerCase().match(/[a-z0-9+#.]{4,}/g) || []).filter(
        (word) => !["with", "using", "built", "that", "this", "from", "into", "their", "your"].includes(word),
      ),
    );
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

function ensureProjectBullets(
  name: string,
  bullets: string[],
  description: string,
  tech: string[],
): string[] {
  const techKeys = new Set(tech.map((item) => item.trim().toLowerCase()));
  const descriptionKey = description.trim().toLowerCase();
  const cleaned = unique(
    bullets.filter((bullet) => {
      const text = bullet.trim();
      if (!text) return false;
      if (descriptionKey && text.toLowerCase() === descriptionKey) return false;
      const parts = text
        .split(/[,;|]/)
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      if (
        parts.length >= 2 &&
        parts.every((part) => techKeys.has(part))
      ) {
        return false;
      }
      return true;
    }),
  );
  if (cleaned.length < 3) {
    cleaned.push(
      `Built ${name}${tech.length ? ` using ${tech.join(", ")}` : ""}.`,
    );
  }
  return unique(cleaned);
}

function sanitizeGeneratedResume(
  resume: TailoredResumeData,
  input: ResumeBuildInput,
  matchedKeywords: string[],
  missingKeywords: string[],
): TailoredResumeData {
  const base = cleanText(input.resumeText);
  const evidence = [
    base,
    input.latestProjectName,
    input.latestProjectTech,
    input.latestProjectDetails,
  ]
    .filter(Boolean)
    .join("\n");
  const profile = heuristicProfile(base);
  const unsupported = (text: string) =>
    JD_KEYWORDS.filter((term) => hasTerm(text, term) && !hasTerm(evidence, term));

  let removed = false;
  const fallbackSummary = cleanSummary(
    profile.identity.summary,
    profile.identity.name,
    profile.identity.location,
  );
  const neutralSummary = `${profile.identity.headline || "Professional"} with hands-on experience across ${matchedKeywords
    .slice(0, 6)
    .join(", ")}.`;
  const safeFallbackSummary = SLOP_RE.test(fallbackSummary)
    ? neutralSummary
    : fallbackSummary;
  const safeSummary =
    unsupported(resume.summary).length > 0 || SLOP_RE.test(resume.summary)
      ? safeFallbackSummary.length >= 70
        ? safeFallbackSummary
        : neutralSummary
      : cleanSummary(resume.summary, profile.identity.name, profile.identity.location);
  if (safeSummary !== resume.summary) removed = true;

  const fallbackHeadline = [
    input.targetRole?.trim() || profile.identity.headline,
    matchedKeywords.slice(0, 2).join(" / ") || profile.skills.primary.slice(0, 2).join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
  // Use the deterministic "role · top skills" headline. It is concise and
  // avoids model-added adjectives.
  const safeHeadline = fallbackHeadline || resume.headline;
  if (safeHeadline !== resume.headline) removed = true;

  const detectedTools = JD_KEYWORDS.filter((term) => hasTerm(evidence, term));
  const safeSkills = unique([
    ...resume.coreSkills,
    ...profile.skills.primary,
    ...profile.skills.secondary,
    ...detectedTools,
  ])
    .filter((skill) => hasTerm(evidence, skill))
    .sort((a, b) => {
      const ai = matchedKeywords.findIndex((term) => hasTerm(a, term));
      const bi = matchedKeywords.findIndex((term) => hasTerm(b, term));
      if (ai !== bi) return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
      return 0;
    });
  if (safeSkills.length < resume.coreSkills.length) removed = true;

  const experienceRepair = repairExperience(resume, base);
  if (experienceRepair.removed) removed = true;
  let safeExperience = experienceRepair.roles.map((role) => {
    const kept = role.bullets.filter((bullet) => unsupported(bullet).length === 0);
    if (kept.length !== role.bullets.length) removed = true;
    return { ...role, bullets: kept };
  });

  // Reject any role whose company or title does not exist in the base resume.
  const baseNormText = base.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  safeExperience = safeExperience.filter((role) => {
    const company = role.company
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const title = role.role.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const companyOk =
      Boolean(company) && company !== "independent" && baseNormText.includes(company);
    const titleOk = Boolean(title) && baseNormText.includes(title);
    return companyOk || titleOk;
  });

  // The model sometimes drops a role. Put every real role from the base
  // resume back, without inventing bullets for it.
  const parsedBase = extractExperienceFromText(base, [
    ...profile.skills.primary,
    ...profile.skills.secondary,
  ]);
  const baseExperience = parsedBase.length ? parsedBase : profile.experience;
  const keptCompanies = new Set(
    safeExperience.map((role) => role.company.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()),
  );
  const keptRolePeriods = new Set(
    safeExperience.map((role) =>
      `${role.role.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${role.period
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()}`,
    ),
  );
  const missingRoles = baseExperience
    .filter((role) => {
      const company = role.company.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const rolePeriod = `${role.role
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()}|${role.period.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
      return !keptCompanies.has(company) && !keptRolePeriods.has(rolePeriod);
    })
    .map((role) => ({
      company: role.company,
      role: role.role,
      period: role.period,
      location: role.location,
      bullets: (role.highlights.length ? role.highlights : [role.summary])
        .filter(Boolean)
        .filter((bullet) => unsupported(bullet).length === 0),
    }));
  if (missingRoles.length) {
    removed = true;
    safeExperience = [...safeExperience, ...missingRoles].sort(
      (a, b) => periodWeight(b.period) - periodWeight(a.period),
    );
  }

  // Replace AI filler with the candidate's original evidence for that role.
  const normKey = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  safeExperience = safeExperience.map((role) => {
    const baseRole =
      baseExperience.find(
        (entry) =>
          normKey(entry.company) === normKey(role.company) &&
          normKey(entry.role) === normKey(role.role),
      ) ||
      baseExperience.find(
        (entry) =>
          normKey(entry.role) === normKey(role.role) &&
          normKey(entry.period) === normKey(role.period),
      );
    const original = (
      baseRole?.highlights.length ? baseRole.highlights : [baseRole?.summary]
    )
      .filter((bullet): bullet is string => Boolean(bullet))
      .filter(
        (bullet) => !SLOP_RE.test(bullet) && unsupported(bullet).length === 0,
      );
    const hadSlop = role.bullets.some((bullet) => SLOP_RE.test(bullet));
    const cleaned = role.bullets.filter((bullet) => !SLOP_RE.test(bullet));
    let bullets = (hadSlop ? unique([...cleaned, ...original]) : cleaned).filter(Boolean);
    if (bullets.length < original.length) {
      console.warn(
        `[resume] preserving ${original.length - bullets.length} base bullet(s) for ${role.role} / ${role.company}`,
      );
      bullets = original;
      removed = true;
    }
    if (hadSlop) removed = true;
    return { ...role, bullets: bullets.length ? bullets : original };
  });

  const parsedProjects = parseProjectSection(base);
  const generatedProjectMap = new Map(
    resume.projects.map((project) => [
      project.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
      project,
    ]),
  );
  const safeProjects = parsedProjects.map((project) => {
    const canonicalKey = project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const generated =
      generatedProjectMap.get(canonicalKey) ||
      resume.projects.find((entry) => {
        const other = entry.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
        return other.includes(canonicalKey) || canonicalKey.includes(other);
      });
    const generatedBullets = (generated?.bullets || []).filter(
      (bullet) => unsupported(bullet).length === 0,
    );
    const hadSlop = generatedBullets.some((bullet) => SLOP_RE.test(bullet));
    const kept =
      hadSlop || generatedBullets.length < project.bullets.length
        ? project.bullets
        : generatedBullets;
    if (hadSlop || (generated && kept.length !== generated.bullets.length)) {
      removed = true;
    }
    const tech = enrichProjectTech(
      { ...project, bullets: kept.length ? kept : project.bullets },
      matchedKeywords,
    );
    const baseBullets = kept.length ? kept : project.bullets;
    const description =
      generated?.description ||
      project.description ||
      `${project.name} project${tech.length ? ` using ${tech.join(", ")}` : ""}.`;
    const bullets = ensureProjectBullets(
      project.name,
      baseBullets,
      description,
      tech,
    );
    if (bullets.length < 3 || !tech.length) {
      console.warn(
        `[resume] project ${project.name} has ${bullets.length} bullet(s) and ${tech.length} tech item(s)`,
      );
    }
    return {
      name: project.name,
      description,
      tech,
      bullets,
      link: generated?.link || project.link,
    };
  });

  const fallbackProjects = resume.projects
    .filter((project) => {
      const name = project.name.toLowerCase();
      return (
        !["experience", "education", "independent", "stack"].includes(name) &&
        !/^(introduced|built|delivered|implemented|designed|led|stack)\b/i.test(name)
      );
    })
    .map((project) => {
      const bullets = project.bullets.filter(
        (bullet) => unsupported(bullet).length === 0,
      );
      const tech = enrichProjectTech({ ...project, bullets }, matchedKeywords);
      const description =
        project.description ||
        `${project.name} project${tech.length ? ` using ${tech.join(", ")}` : ""}.`;
      return {
        ...project,
        description,
        tech,
        bullets: ensureProjectBullets(project.name, bullets, description, tech),
      };
    });

  const safeCertifications = resume.certifications.filter(
    (entry) => unsupported(entry).length === 0,
  );
  if (safeCertifications.length !== resume.certifications.length) removed = true;

  // Deterministic changelog instead of model commentary.
  const safeChanges = [
    "Kept every real role, company and date from the base resume.",
    matchedKeywords.length
      ? `Prioritised ${matchedKeywords.slice(0, 5).join(", ")} where your evidence supports it.`
      : "Kept the original evidence without adding unsupported skills.",
    missingKeywords.length
      ? `Left ${missingKeywords.length} job requirement${missingKeywords.length === 1 ? "" : "s"} as gaps instead of inserting them.`
      : "No unsupported job requirements were added.",
    "Applied the fixed ATS Classic template.",
  ];

  const normalizeOutput = (value: string) =>
    String(value || "")
      .replace(/\bFast\s*API\b/gi, "FastAPI")
      .replace(/\bComputer\s+Application\b/gi, "Computer Applications")
      .replace(
        /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{4})\s*[-–—]\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{4}|Present|Current|Now)/gi,
        "$1 – $2",
      )
      .replace(
        /\b((?:19|20)\d{2})\s*[-–—]\s*((?:19|20)\d{2}|Present|Current|Now)\b/gi,
        "$1 – $2",
      );

  const outputProjects = parsedProjects.length ? safeProjects : fallbackProjects;
  return {
    ...resume,
    headline: normalizeOutput(safeHeadline),
    summary: normalizeOutput(safeSummary),
    coreSkills: safeSkills.map(normalizeOutput),
    experience: safeExperience.map((role) => ({
      ...role,
      period: normalizeOutput(role.period),
      bullets: role.bullets.map(normalizeOutput),
    })),
    projects: outputProjects.map((project) => ({
      ...project,
      description: normalizeOutput(project.description),
      tech: project.tech.map(normalizeOutput),
      bullets: project.bullets.map(normalizeOutput),
    })),
    education: resume.education.map(normalizeOutput),
    certifications: safeCertifications.map(normalizeOutput),
    matchedKeywords,
    missingKeywords,
    changes: safeChanges.slice(0, 6),
  };
}

export function renderResumeText(resume: TailoredResumeData) {
  const contact = [
    resume.header.email,
    resume.header.phone,
    resume.header.location,
    ...resume.header.links.map((link) => link.url),
  ]
    .filter(Boolean)
    .join(" · ");

  const lines: string[] = [
    resume.header.name,
    resume.headline,
    contact,
    "",
    "SUMMARY",
    resume.summary,
    "",
    "CORE SKILLS",
    resume.coreSkills.join(" · "),
    "",
    "EXPERIENCE",
  ];

  for (const role of resume.experience) {
    lines.push(
      `${role.role}${role.company ? ` — ${role.company}` : ""}${role.period ? ` | ${role.period}` : ""}${role.location ? ` | ${role.location}` : ""}`,
    );
    for (const bullet of role.bullets) lines.push(`• ${bullet}`);
    lines.push("");
  }

  if (resume.projects.length) {
    lines.push("PROJECTS");
    for (const project of resume.projects) {
      lines.push(
        `${project.name}${project.tech.length ? ` | ${project.tech.join(", ")}` : ""}${
          project.link ? ` | ${project.link}` : ""
        }`,
      );
      for (const bullet of project.bullets) lines.push(`• ${bullet}`);
      lines.push("");
    }
  }

  if (resume.education.length) {
    lines.push("EDUCATION");
    for (const entry of resume.education) lines.push(`• ${entry}`);
    lines.push("");
  }

  if (resume.certifications.length) {
    lines.push("CERTIFICATIONS");
    for (const entry of resume.certifications) lines.push(`• ${entry}`);
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function buildTailoredResume(
  input: ResumeBuildInput,
): Promise<ResumeBuildResponse> {
  const started = Date.now();
  const base = cleanText(input.resumeText);
  const jd = cleanText(input.jobDescription);
  const latestText = [
    input.latestProjectName,
    input.latestProjectTech,
    input.latestProjectDetails,
  ]
    .filter(Boolean)
    .join("\n");
  const jdKeywords = extractJdKeywords(jd);
  const evidence = `${base}\n${latestText}`;
  const matchedKeywords = jdKeywords.filter((term) => hasTerm(evidence, term));
  const missingKeywords = jdKeywords
    .filter((term) => !hasTerm(evidence, term))
    .slice(0, 16);
  const atsScore = jdKeywords.length
    ? Math.round((matchedKeywords.length / jdKeywords.length) * 100)
    : 0;

  const inferred = inferTargetFromJd(jd);
  const effectiveInput: ResumeBuildInput = {
    ...input,
    resumeText: base,
    targetRole: input.targetRole?.trim() || inferred.role || undefined,
    company: input.company?.trim() || inferred.company || undefined,
  };

  const generated = await generateResumeWithLlm(effectiveInput);
  const usedLlm = Boolean(generated);
  let resume =
    generated ||
    fallbackResume(effectiveInput, matchedKeywords, missingKeywords);
  resume = sanitizeGeneratedResume(
    resume,
    effectiveInput,
    matchedKeywords,
    missingKeywords,
  );

  // Validation: never accept a silently shortened resume. If the generated
  // output lost base bullets, retry with the deterministic base-preserving
  // builder before rendering.
  const baseProfile = heuristicProfile(base);
  const baseBullets = baseProfile.experience.reduce(
    (sum, role) => sum + (role.highlights?.length || 0),
    0,
  );
  const outputBullets = resume.experience.reduce(
    (sum, role) => sum + role.bullets.length,
    0,
  );
  if (baseBullets > 0 && outputBullets < baseBullets) {
    console.warn(
      `[resume] validation: ${outputBullets}/${baseBullets} base bullets survived; retrying deterministic fallback`,
    );
    resume = sanitizeGeneratedResume(
      fallbackResume(effectiveInput, matchedKeywords, missingKeywords),
      effectiveInput,
      matchedKeywords,
      missingKeywords,
    );
  }
  for (const project of resume.projects) {
    if (project.bullets.length < 3 || project.tech.length === 0) {
      console.warn(
        `[resume] validation: project ${project.name} has ${project.bullets.length} bullet(s) / ${project.tech.length} tech item(s)`,
      );
    }
  }

  const latest = projectFromInput(effectiveInput);
  if (latest) {
    const alreadyThere = resume.projects.some(
      (project) => project.name.toLowerCase() === latest.name.toLowerCase(),
    );
    if (!alreadyThere) resume.projects = [latest, ...resume.projects];
  }

  resume.target = {
    ...resume.target,
    role: effectiveInput.targetRole?.trim() || resume.target.role,
    company: effectiveInput.company?.trim() || resume.target.company,
    matchScore: atsScore,
    atsScore,
  };
  resume.matchedKeywords = matchedKeywords.slice(0, 40);
  resume.missingKeywords = missingKeywords;
  const plainText = renderResumeText(resume);

  return {
    resume: { ...resume, plainText },
    meta: {
      seconds: Math.round((Date.now() - started) / 1000),
      llm: usedLlm,
      sourceWords: base.split(/\s+/).filter(Boolean).length,
      jdKeywords: jdKeywords.length,
    },
  };
}
