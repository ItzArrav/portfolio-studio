import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Briefcase,
  Check,
  Copy,
  Download,
  FileText,
  GitBranch,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Target,
  Trash2,
  UploadCloud,
  Wand2,
} from "lucide-react";
import {
  groupSkills,
  type ResumeBuildResponse,
  type ResumeFit,
  type TailoredResume,
} from "../shared/resume";
import {
  buildResume,
  downloadResumePdf,
  fetchGithubProjects,
  saveResumeVersion,
  type GithubProject,
} from "../lib/api";
import "./StudioPage.css";
import "./StudioPro.css";
import "./JobsPage.css";
import "./ResumeBuilder.css";
import StudioHeader from "../components/StudioHeader";

const LAST_RESULT_KEY = "portfolio-resume-last";
const GITHUB_KEY = "portfolio-github";

function formatDate() {
  return new Date().toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
  });
}

function renderClientText(resume: TailoredResume) {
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
        `${project.name}${project.tech.length ? ` | ${project.tech.join(", ")}` : ""}`,
      );
      if (project.description) lines.push(project.description);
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

function renderMarkdown(resume: TailoredResume): string {
  const contact = [resume.header.email, resume.header.phone, resume.header.location]
    .filter(Boolean)
    .join(" · ");
  const links = resume.header.links
    .filter((link) => link.url)
    .map((link) => `[${link.label || link.url}](${link.url})`)
    .join(" · ");
  const lines = [`# ${resume.header.name || "Your Name"}`];
  if (contact) lines.push("", contact);
  if (links) lines.push("", links);
  if (resume.headline) lines.push("", `**${resume.headline}**`);
  if (resume.summary) lines.push("", "## Summary", "", resume.summary);
  if (resume.coreSkills.length) {
    lines.push("", "## Core skills", "", resume.coreSkills.map((s) => `- ${s}`).join("\n"));
  }
  if (resume.experience.length) {
    lines.push("", "## Experience");
    for (const role of resume.experience) {
      lines.push("", `### ${role.role || "Role"} — ${role.company || "Company"}`);
      if (role.period || role.location) {
        lines.push(`*${[role.period, role.location].filter(Boolean).join(" · ")}*`);
      }
      for (const bullet of role.bullets) lines.push(`- ${bullet}`);
    }
  }
  if (resume.projects.length) {
    lines.push("", "## Projects");
    for (const project of resume.projects) {
      lines.push("", `### ${project.name || "Project"}`);
      if (project.description) lines.push(project.description);
      if (project.tech.length) lines.push(`*${project.tech.join(", ")}*`);
      for (const bullet of project.bullets) lines.push(`- ${bullet}`);
      if (project.link) lines.push(`[${project.link}](${project.link})`);
    }
  }
  if (resume.education.length) {
    lines.push("", "## Education", "", resume.education.map((e) => `- ${e}`).join("\n"));
  }
  if (resume.certifications.length) {
    lines.push(
      "",
      "## Certifications",
      "",
      resume.certifications.map((c) => `- ${c}`).join("\n"),
    );
  }
  return lines.join("\n");
}

function rekeyword(resume: TailoredResume, current: TailoredResume): TailoredResume {
  const currentMatched = new Set(
    current.matchedKeywords.map((keyword) => keyword.toLowerCase()),
  );
  const currentMissing = new Set(
    current.missingKeywords.map((keyword) => keyword.toLowerCase()),
  );
  const skills = new Set(resume.coreSkills.map((skill) => skill.toLowerCase()));
  const matched = [...current.matchedKeywords];
  for (const skill of resume.coreSkills) {
    const lower = skill.toLowerCase();
    if (currentMissing.has(lower) && !currentMatched.has(lower)) {
      matched.push(skill);
      currentMatched.add(lower);
    }
  }
  const missing = current.missingKeywords.filter(
    (keyword) => !skills.has(keyword.toLowerCase()),
  );
  const total = matched.length + missing.length;
  const score = total ? Math.round((matched.length / total) * 100) : current.target.atsScore;
  return {
    ...resume,
    matchedKeywords: matched,
    missingKeywords: missing,
    target: { ...resume.target, atsScore: score, matchScore: score },
  };
}

function normalizeTerm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9+#./]+/g, " ").trim();
}

function skillMatches(skill: string, term: string): boolean {
  const value = normalizeTerm(skill);
  const needle = normalizeTerm(term);
  if (!value || !needle) return false;
  return value === needle || value.includes(needle) || needle.includes(value);
}

function termScore(text: string, terms: string[]): number {
  const blob = ` ${normalizeTerm(text)} `;
  return terms.reduce((score, term) => {
    const needle = normalizeTerm(term);
    return needle && blob.includes(` ${needle} `) ? score + 1 : score;
  }, 0);
}

function rankByTerms(bullets: string[], terms: string[]): string[] {
  return bullets
    .map((bullet, index) => ({ bullet, index, score: termScore(bullet, terms) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.bullet);
}

function trimSummary(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const sentences = cut.match(/[^.!?]+[.!?]+/g);
  const value = sentences?.join("").trim() || cut.replace(/\s+\S*$/, "").trim();
  return value ? `${value}${/[.!?]$/.test(value) ? "" : "…"}` : cut;
}

type OnePageVariant = { resume: TailoredResume; fit: ResumeFit };

const FIT_LEVELS: ResumeFit[] = [
  { body: 11.4, section: 8, roleGap: 7, bulletGap: 3, line: 1.1, heading: 12.2 },
  { body: 11, section: 7.5, roleGap: 6.5, bulletGap: 2.8, line: 1.08, heading: 12 },
  { body: 10.8, section: 7, roleGap: 6, bulletGap: 2.5, line: 1.05, heading: 11.5 },
  { body: 10.4, section: 6.5, roleGap: 5.5, bulletGap: 2.2, line: 1.03, heading: 11.2 },
  { body: 10, section: 6, roleGap: 5, bulletGap: 2, line: 1, heading: 11 },
  { body: 9.8, section: 5.5, roleGap: 4.5, bulletGap: 1.8, line: 1, heading: 10.8 },
  { body: 9.5, section: 5, roleGap: 4, bulletGap: 1.5, line: 1, heading: 10.5 },
];

function cleanProjectBullets(
  project: TailoredResume["projects"][number],
  tech: string[],
): string[] {
  return project.bullets
    .map((bullet) =>
      bullet.replace(/^[•●▪‣\-–—]\s*/, "").trim(),
    )
    .filter(Boolean)
    .filter((bullet) => {
      const text = bullet.trim();
      if (project.description && text.toLowerCase() === project.description.trim().toLowerCase()) {
        return false;
      }
      const techKeys = new Set(tech.map((item) => item.trim().toLowerCase()));
      const parts = text
        .split(/[,;|]/)
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      return !(parts.length >= 2 && parts.every((part) => techKeys.has(part)));
    })
    .map((bullet) => {
      const trimmed = bullet
        .replace(/\s*,?\s*(handling|supporting|including)\s+(dynamic|various|multiple|complex|the|a|an)$/i, "")
        .trim();
      return trimmed && /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
    })
    .filter(Boolean);
}

function buildOnePageVariants(
  resume: TailoredResume,
  mode: "all" | "required" = "required",
): OnePageVariant[] {
  void mode;
  const terms = [
    ...new Set([
      ...resume.matchedKeywords,
      ...resume.missingKeywords,
      ...resume.target.role
        .toLowerCase()
        .split(/\s+/)
        .filter((word) => word.length > 2),
    ]),
  ];
  const roles = resume.experience.map((role) => ({
    ...role,
    bullets: rankByTerms(role.bullets, terms),
  }));
  const projects = resume.projects.map((project) => {
    const tech = project.tech.length ? project.tech : inferProjectTech(project);
    return {
      ...project,
      tech,
      bullets: rankByTerms(cleanProjectBullets(project, tech), terms),
    };
  });
  const full: TailoredResume = {
    ...resume,
    summary: resume.summary,
    coreSkills: [...resume.coreSkills],
    experience: roles,
    projects,
    education: [...resume.education],
    certifications: [...resume.certifications],
  };
  const variants: OnePageVariant[] = FIT_LEVELS.map((fit) => ({
    resume: full,
    fit,
  }));

  // Only after spacing and font have been exhausted do we remove bullets.
  let currentRoles = roles.map((role) => ({ ...role, bullets: [...role.bullets] }));
  let currentProjects = projects.map((project) => ({
    ...project,
    bullets: [...project.bullets],
  }));
  const minBullets =
    currentRoles.length + currentProjects.length;
  const totalBullets = () =>
    currentRoles.reduce((sum, role) => sum + role.bullets.length, 0) +
    currentProjects.reduce((sum, project) => sum + project.bullets.length, 0);

  while (totalBullets() > minBullets) {
    const candidates: Array<{
      kind: "role" | "project";
      index: number;
      bulletIndex: number;
      score: number;
    }> = [];
    currentRoles.forEach((role, index) => {
      if (role.bullets.length <= 1) return;
      role.bullets.forEach((bullet, bulletIndex) => {
        candidates.push({
          kind: "role",
          index,
          bulletIndex,
          score: termScore(bullet, terms),
        });
      });
    });
    currentProjects.forEach((project, index) => {
      if (project.bullets.length <= 1) return;
      project.bullets.forEach((bullet, bulletIndex) => {
        candidates.push({
          kind: "project",
          index,
          bulletIndex,
          score: termScore(bullet, terms),
        });
      });
    });
    if (!candidates.length) break;
    candidates.sort(
      (a, b) =>
        a.score - b.score ||
        b.bulletIndex - a.bulletIndex ||
        (a.kind === b.kind ? 0 : a.kind === "role" ? -1 : 1),
    );
    const best = candidates[0];
    if (best.kind === "role") {
      currentRoles[best.index].bullets.splice(best.bulletIndex, 1);
    } else {
      currentProjects[best.index].bullets.splice(best.bulletIndex, 1);
    }
    variants.push({
      resume: {
        ...full,
        experience: currentRoles.map((role) => ({
          ...role,
          bullets: [...role.bullets],
        })),
        projects: currentProjects.map((project) => ({
          ...project,
          bullets: [...project.bullets],
        })),
      },
      fit: FIT_LEVELS[FIT_LEVELS.length - 1],
    });
  }

  return variants;
}

const PROJECT_TECH_TERMS = [
  "Python", "TypeScript", "JavaScript", "React", "Next.js", "Node.js", "Express",
  "FastAPI", "Django", "Flask", "Java", "Go", "Rust", "C++", "C#", "PostgreSQL",
  "MySQL", "MongoDB", "Redis", "Docker", "Kubernetes", "AWS", "GCP", "Azure",
  "Terraform", "Kafka", "GraphQL", "REST", "CI/CD", "Git", "Linux", "LangChain",
  "OpenAI", "PyTorch", "TensorFlow", "Spark", "Airflow", "dbt",
];

function inferProjectTech(
  project: TailoredResume["projects"][number],
): string[] {
  const text = ` ${project.name} ${project.bullets.join(" ")} `.toLowerCase();
  return PROJECT_TECH_TERMS.filter((term) => {
    const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
  }).slice(0, 6);
}

function ResumeSheet({
  resume,
  onepage = false,
  measure = false,
  fit,
}: {
  resume: TailoredResume;
  onepage?: boolean;
  measure?: boolean;
  fit?: ResumeFit;
}) {
  const seenLinks = new Set<string>();
  const links = resume.header.links
    .map((link) => ({ ...link, url: link.url.trim() }))
    .filter((link) => /^https?:\/\/[a-z0-9-]+\.[a-z0-9.-]+/i.test(link.url))
    .filter((link) => {
      const key = link.url.toLowerCase().replace(/\/$/, "");
      if (seenLinks.has(key)) return false;
      seenLinks.add(key);
      return true;
    })
    .slice(0, 4);
  const contact = [
    resume.header.email,
    resume.header.phone,
    resume.header.location,
    ...links.map((link) => link.url),
  ].filter(Boolean);

  return (
    <article
      id={measure ? undefined : "resume-sheet"}
      className={`resume-sheet ${onepage ? "is-onepage" : ""}`}
      aria-label="Tailored resume preview"
      style={
        fit
          ? ({
              "--resume-body": `${fit.body}pt`,
              "--resume-section": `${fit.section}pt`,
              "--resume-role-gap": `${fit.roleGap}pt`,
              "--resume-bullet-gap": `${fit.bulletGap}pt`,
              "--resume-line": fit.line,
              "--resume-heading": `${fit.heading}pt`,
            } as CSSProperties)
          : undefined
      }
    >
      <header className="resume-sheet-head">
        <h2>{resume.header.name || "Your Name"}</h2>
        {resume.headline && <p className="resume-sheet-headline">{resume.headline}</p>}
        {contact.length > 0 && (
          <p className="resume-sheet-contact">{contact.join("  |  ")}</p>
        )}
      </header>

      {resume.summary && (
        <section className="resume-sheet-section">
          <h3>Professional Summary</h3>
          <p>{resume.summary}</p>
        </section>
      )}

      {resume.coreSkills.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Core Skills</h3>
          <div className="resume-sheet-skill-groups">
            {groupSkills(resume.coreSkills).map((group) => (
              <p className="resume-sheet-skill-line" key={group.label}>
                <strong>{group.label}:</strong> {group.skills.join(", ")}
              </p>
            ))}
          </div>
        </section>
      )}

      {resume.experience.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Experience</h3>
          <div className="resume-sheet-roles">
            {resume.experience.map((role, index) => (
              <div className="resume-sheet-role" key={`${role.company}-${role.role}-${index}`}>
                <div className="resume-sheet-role-head">
                  <div>
                    <strong>{role.role || "Role"}</strong>
                    {role.company && (
                      <span className="resume-sheet-company">{role.company}</span>
                    )}
                  </div>
                  <em>{[role.period, role.location].filter(Boolean).join(" · ")}</em>
                </div>
                {role.bullets.length > 0 && (
                  <ul>
                    {role.bullets.map((bullet, bulletIndex) => (
                      <li key={bulletIndex}>{bullet}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {resume.projects.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Projects</h3>
          <div className="resume-sheet-roles">
            {resume.projects.map((project, index) => {
              const tech = project.tech.length
                ? project.tech
                : inferProjectTech(project);
              const bullets = cleanProjectBullets(project, tech);
              return (
              <div className="resume-sheet-role" key={`${project.name}-${index}`}>
                <div className="resume-sheet-role-head">
                  <div className="resume-sheet-project-title">
                    <strong>{project.name}</strong>
                    {tech.length > 0 && (
                      <span className="resume-sheet-tech">— {tech.join(", ")}</span>
                    )}
                  </div>
                  {project.link && (
                    <em className="resume-sheet-link">
                      {project.link.replace(/^https?:\/\//, "")}
                    </em>
                  )}
                </div>
                {project.description && (
                  <p className="resume-sheet-project-desc">{project.description}</p>
                )}
                {bullets.length > 0 && (
                  <ul>
                    {bullets.map((bullet, bulletIndex) => (
                      <li key={bulletIndex}>{bullet}</li>
                    ))}
                  </ul>
                )}
              </div>
              );
            })}
          </div>
        </section>
      )}

      {resume.education.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Education</h3>
          <ul className="resume-sheet-flat">
            {resume.education.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </section>
      )}

      {resume.certifications.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Certifications</h3>
          <ul className="resume-sheet-flat">
            {resume.certifications.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

export default function ResumeBuilderPage() {
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [company, setCompany] = useState("");
  const [latestProjectName, setLatestProjectName] = useState("");
  const [latestProjectTech, setLatestProjectTech] = useState("");
  const [latestProjectDetails, setLatestProjectDetails] = useState("");
  const [latestProjectDescription, setLatestProjectDescription] = useState("");
  const [latestProjectLink, setLatestProjectLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<ResumeBuildResponse | null>(null);
  const [editedResume, setEditedResume] = useState<TailoredResume | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [skillDraft, setSkillDraft] = useState("");
  const [github, setGithub] = useState("");
  const [githubProjects, setGithubProjects] = useState<GithubProject[]>([]);
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubError, setGithubError] = useState("");
  const [githubNote, setGithubNote] = useState("");
  const [versionBusy, setVersionBusy] = useState(false);
  const [versionNote, setVersionNote] = useState("");
  const [printVariants, setPrintVariants] = useState<OnePageVariant[] | null>(null);
  const [printIndex, setPrintIndex] = useState<number | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfNote, setPdfNote] = useState("");
  const [exportKind, setExportKind] = useState<"all" | "required">("all");
  const skillsMeasureRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LAST_RESULT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ResumeBuildResponse;
      if (parsed?.resume?.plainText) {
        setResult(parsed);
        setEditedResume(parsed.resume);
        if (parsed.resume.target?.role) setTargetRole(parsed.resume.target.role);
        if (parsed.resume.target?.company) setCompany(parsed.resume.target.company);
      }
    } catch {
      /* ignore malformed saved output */
    }
    try {
      const savedGithub = localStorage.getItem(GITHUB_KEY);
      if (savedGithub) setGithub(savedGithub);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!printVariants) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      window.requestAnimationFrame(() => {
        const items = skillsMeasureRef.current?.querySelectorAll<HTMLElement>(
          ".resume-measure-item",
        );
        if (!items?.length) return;
        // A4 with 10/11mm PDF margins: 188mm x 277mm at 96dpi ≈ 710 x 1047 CSS px.
        // Keep a safety margin so Chromium never clips the last line.
        const heightLimit = 1000;
        let chosen = items.length - 1;
        for (let index = 0; index < items.length; index += 1) {
          if (items[index].scrollHeight <= heightLimit) {
            chosen = index;
            break;
          }
        }
        setPrintIndex(chosen);
      });
    };
    if (document.fonts?.ready) {
      void document.fonts.ready.then(measure).catch(measure);
    } else {
      measure();
    }
    return () => {
      cancelled = true;
    };
  }, [printVariants]);

  useEffect(() => {
    if (printIndex === null || !printVariants) return;
    let cancelled = false;
    setPdfBusy(true);
    setPdfNote("");
    const chosen = printVariants[printIndex];
    const slug =
      String(chosen.resume.header.name || "resume")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "resume";
    const filename = `${slug}-${exportKind === "required" ? "skills-" : ""}resume.pdf`;
    void downloadResumePdf(chosen.resume, filename, chosen.fit)
      .catch((err) => {
        if (!cancelled) setPdfNote(`PDF export failed: ${(err as Error).message}`);
      })
      .finally(() => {
        if (cancelled) return;
        setPdfBusy(false);
        setPrintVariants(null);
        setPrintIndex(null);
      });
    return () => {
      cancelled = true;
    };
  }, [printIndex, printVariants, exportKind]);

  const canBuild = useMemo(
    () =>
      (mode === "upload" ? Boolean(file) : pasted.trim().length > 200) &&
      jobDescription.trim().length >= 80,
    [mode, file, pasted, jobDescription],
  );

  const jdLooksThin = useMemo(() => {
    const jd = jobDescription.trim();
    if (jd.length < 80) return false;
    return !/(responsibilit|requirement|qualification|preferred skills|job description|role overview|about the role|what you.ll do|who you are|experience required|education qualification|freshers?|candidates should|key responsibilities)/i.test(
      jd,
    );
  }, [jobDescription]);

  const jdMatchesProject = useMemo(
    () =>
      jobDescription.trim().length > 80 &&
      latestProjectDetails.trim().length > 80 &&
      jobDescription.trim() === latestProjectDetails.trim(),
    [jobDescription, latestProjectDetails],
  );

  function pickFile(next: File | null) {
    if (!next) return;
    setWarning("");
    const ext = next.name.split(".").pop()?.toLowerCase() || "";
    if (!["pdf", "docx", "doc", "txt", "md", "markdown", "rtf"].includes(ext)) {
      setWarning("Use a PDF, DOCX, TXT or MD file.");
      return;
    }
    if (next.size > 8 * 1024 * 1024) {
      setWarning("That file is over 8 MB. Try a smaller version.");
      return;
    }
    setFile(next);
  }

  async function loadSampleResume() {
    setWarning("");
    try {
      const response = await fetch("/sample-resume.txt");
      if (!response.ok) throw new Error("Sample unavailable");
      setPasted(await response.text());
      setMode("paste");
    } catch {
      setWarning("Sample unavailable — upload or paste your own resume.");
    }
  }

  async function run() {
    if (loading) return;
    setError("");
    setWarning("");
    if (!canBuild) {
      setWarning(
        mode === "upload"
          ? "Upload your base resume and paste the job description."
          : "Paste your base resume and the job description.",
      );
      return;
    }
    setLoading(true);
    try {
      const next = await buildResume({
        file: mode === "upload" ? file || undefined : undefined,
        resumeText: mode === "paste" ? pasted : undefined,
        jobDescription,
        targetRole,
        company,
        latestProjectName,
        latestProjectTech,
        latestProjectDetails,
        latestProjectDescription,
        latestProjectLink,
      });
      setResult(next);
      setEditedResume(next.resume);
      setEditMode(false);
      try {
        localStorage.setItem(LAST_RESULT_KEY, JSON.stringify(next));
      } catch {
        /* result is still available on screen */
      }
      window.setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function commitResume(next: TailoredResume) {
    const withText = { ...next, plainText: renderClientText(next) };
    const nextResult = result
      ? { ...result, resume: withText }
      : { resume: withText, meta: { seconds: 0, llm: false, sourceWords: 0, jdKeywords: 0 } };
    setEditedResume(withText);
    setResult(nextResult);
    try {
      localStorage.setItem(LAST_RESULT_KEY, JSON.stringify(nextResult));
    } catch {
      /* keep working in memory */
    }
  }

  function patchResume(patch: Partial<TailoredResume>) {
    if (!editedResume) return;
    commitResume({ ...editedResume, ...patch });
  }

  function patchHeader(patch: Partial<TailoredResume["header"]>) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      header: { ...editedResume.header, ...patch },
    });
  }

  function addSkill(skill: string) {
    if (!editedResume) return;
    const value = skill.trim();
    if (!value) return;
    const nextSkills = [...editedResume.coreSkills];
    if (!nextSkills.some((entry) => entry.toLowerCase() === value.toLowerCase())) {
      nextSkills.push(value);
    }
    commitResume(
      rekeyword({ ...editedResume, coreSkills: nextSkills }, editedResume),
    );
    setSkillDraft("");
  }

  function removeSkill(skill: string) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      coreSkills: editedResume.coreSkills.filter((entry) => entry !== skill),
    });
  }

  async function loadGithubProjects() {
    const profile = github.trim();
    if (!profile) {
      setGithubError("Add your GitHub profile first.");
      return;
    }
    setGithubBusy(true);
    setGithubError("");
    setGithubNote("");
    setGithubProjects([]);
    try {
      const data = await fetchGithubProjects({
        profile,
        jobDescription,
        targetRole,
      });
      setGithub(data.profileUrl);
      setGithubProjects(data.projects);
      try {
        localStorage.setItem(GITHUB_KEY, data.profileUrl);
      } catch {
        /* ignore */
      }
      if (editedResume) {
        const hasLink = editedResume.header.links.some(
          (link) => link.url.toLowerCase() === data.profileUrl.toLowerCase(),
        );
        if (!hasLink) {
          commitResume({
            ...editedResume,
            header: {
              ...editedResume.header,
              links: [
                ...editedResume.header.links,
                { label: "GitHub", url: data.profileUrl },
              ].slice(0, 6),
            },
          });
        }
      }
      setGithubNote(
        data.projects.length
          ? "Tick the projects you want in this resume. Only public repos are shown."
          : "No public projects found on that profile.",
      );
    } catch (err) {
      setGithubError((err as Error).message);
    } finally {
      setGithubBusy(false);
    }
  }

  function toggleGithubProject(repo: GithubProject) {
    if (!editedResume) return;
    const exists = editedResume.projects.some(
      (project) => project.link.toLowerCase() === repo.url.toLowerCase(),
    );
    if (exists) {
      commitResume({
        ...editedResume,
        projects: editedResume.projects.filter(
          (project) => project.link.toLowerCase() !== repo.url.toLowerCase(),
        ),
      });
      return;
    }
    commitResume({
      ...editedResume,
      projects: [
        {
          name: repo.name.slice(0, 160),
          description: repo.description.slice(0, 400),
          tech: repo.suggestedTech,
          bullets: repo.suggestedBullets,
          link: repo.url,
        },
        ...editedResume.projects,
      ],
    });
  }

  function updateRoleBullets(index: number, value: string) {
    if (!editedResume) return;
    const experience = editedResume.experience.map((role, roleIndex) =>
      roleIndex === index
        ? {
            ...role,
            bullets: value
              .split("\n")
              .map((line) => line.replace(/^[-•*]\s*/, "").trim())
              .filter(Boolean),
          }
        : role,
    );
    commitResume({ ...editedResume, experience });
  }

  function updateProjectBullets(index: number, value: string) {
    if (!editedResume) return;
    const projects = editedResume.projects.map((project, projectIndex) =>
      projectIndex === index
        ? {
            ...project,
            bullets: value
              .split("\n")
              .map((line) => line.replace(/^[-•*]\s*/, "").trim())
              .filter(Boolean),
          }
        : project,
    );
    commitResume({ ...editedResume, projects });
  }

  function addExperience() {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      experience: [
        ...editedResume.experience,
        {
          company: "Company / organisation",
          role: "Role or internship",
          period: "2025 — Present",
          location: "",
          bullets: ["Add one concrete contribution or outcome."],
        },
      ],
    });
  }

  function updateExperienceField(
    index: number,
    patch: Partial<TailoredResume["experience"][number]>,
  ) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      experience: editedResume.experience.map((role, roleIndex) =>
        roleIndex === index ? { ...role, ...patch } : role,
      ),
    });
  }

  function removeExperience(index: number) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      experience: editedResume.experience.filter(
        (_, roleIndex) => roleIndex !== index,
      ),
    });
  }

  function moveExperience(index: number, direction: -1 | 1) {
    if (!editedResume) return;
    const target = index + direction;
    if (target < 0 || target >= editedResume.experience.length) return;
    const experience = [...editedResume.experience];
    [experience[index], experience[target]] = [experience[target], experience[index]];
    commitResume({ ...editedResume, experience });
  }

  function addProject() {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      projects: [
        ...editedResume.projects,
        {
          name: "Project name",
          description: "One line on what it is and who it is for.",
          tech: [],
          bullets: ["Add what you built and the outcome."],
          link: "",
        },
      ],
    });
  }

  function updateProjectField(
    index: number,
    patch: Partial<TailoredResume["projects"][number]>,
  ) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      projects: editedResume.projects.map((project, projectIndex) =>
        projectIndex === index ? { ...project, ...patch } : project,
      ),
    });
  }

  function removeProject(index: number) {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      projects: editedResume.projects.filter(
        (_, projectIndex) => projectIndex !== index,
      ),
    });
  }

  function moveProject(index: number, direction: -1 | 1) {
    if (!editedResume) return;
    const target = index + direction;
    if (target < 0 || target >= editedResume.projects.length) return;
    const projects = [...editedResume.projects];
    [projects[index], projects[target]] = [projects[target], projects[index]];
    commitResume({ ...editedResume, projects });
  }

  async function copyText() {
    if (!editedResume) return;
    try {
      await navigator.clipboard.writeText(
        editedResume.plainText || renderClientText(editedResume),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy. Use Download instead.");
    }
  }

  function downloadText() {
    if (!editedResume) return;
    const blob = new Blob(
      [editedResume.plainText || renderClientText(editedResume)],
      { type: "text/plain;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const name = editedResume.header.name || "resume";
    link.href = url;
    link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-resume.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function downloadMarkdown() {
    if (!editedResume) return;
    const blob = new Blob([renderMarkdown(editedResume)], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const name = editedResume.header.name || "resume";
    link.href = url;
    link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-resume.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function saveVersion() {
    if (!editedResume) return;
    const suggested = `${editedResume.target.role || "Resume"}${
      editedResume.target.company ? ` — ${editedResume.target.company}` : ""
    }`;
    const name = window.prompt("Save this resume as", suggested);
    if (!name) return;
    setVersionBusy(true);
    setVersionNote("");
    try {
      await saveResumeVersion(name, editedResume);
      setVersionNote("Saved. Open Workspace → Resume versions to reuse it.");
    } catch (err) {
      setVersionNote((err as Error).message);
    } finally {
      setVersionBusy(false);
    }
  }

  function printOnePage(mode: "all" | "required") {
    if (!resumeView) return;
    setPdfNote("");
    setPdfBusy(true);
    setExportKind(mode);
    setPrintIndex(null);
    setPrintVariants(buildOnePageVariants(resumeView, mode));
  }

  useEffect(() => {
    const name = editedResume?.header.name || result?.resume.header.name;
    document.title = name
      ? `${name} — Resume`
      : "Portfolio Jobs — resume-grounded job search";
    return () => {
      document.title = "Portfolio Jobs — resume-grounded job search";
    };
  }, [editedResume?.header.name, result?.resume.header.name]);

  function reset() {
    setResult(null);
    setEditedResume(null);
    setEditMode(false);
    setCopied(false);
    try {
      localStorage.removeItem(LAST_RESULT_KEY);
    } catch {
      /* ignore */
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const resumeView = editedResume ?? result?.resume ?? null;

  return (
    <div className="studio-root studio-v2 studio-v3 resume-builder" data-theme="ember">
      <div className="grain" aria-hidden="true" />

      <StudioHeader page="resume" />

      <main>
        <section className="studio-hero jobs-hero resume-hero">
          <div className="shell studio-hero-grid">
            <div className="studio-copy">
              <span className="studio-kicker">
                <span className="studio-kicker-index">Resume Builder</span>
                <span>ATS tailored</span>
                <span className="studio-kicker-rule" />
                <span>Truthful by design</span>
              </span>
              <h1 className="display studio-title">
                Build the resume
                <br />
                for <em>this role.</em>
              </h1>
              <p className="studio-lede">
                Paste a job description, add your base resume, and tell us about the latest
                project you built. We reorder the evidence, rewrite the summary and tune the
                bullets for that role — without inventing experience.
              </p>

              <ol className="studio-manifest">
                <li>
                  <span>01</span>
                  <div>
                    <strong>Base resume</strong>
                    <em>Upload or paste</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>02</span>
                  <div>
                    <strong>Job description</strong>
                    <em>Paste the real JD</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>03</span>
                  <div>
                    <strong>Latest project</strong>
                    <em>Optional, but powerful</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>04</span>
                  <div>
                    <strong>Tailored resume</strong>
                    <em>Review, print, apply</em>
                  </div>
                  <i>↗</i>
                </li>
              </ol>

              <p className="studio-aside">
                <Lock size={13} />
                Your base resume stays server-side. The tailored version is generated for review,
                not auto-submitted anywhere.
              </p>

              <div className="resume-back-links">
                <Link to="/studio" className="cv-back">
                  <ArrowLeft size={13} /> Job search
                </Link>
                <Link to="/studio/workspace" className="cv-back">
                  Workspace <ArrowRight size={13} />
                </Link>
              </div>
            </div>

            <div className="studio-card-wrap">
              <div className="studio-card jobs-card resume-card">
                <div className="studio-card-top">
                  <span>Resume builder</span>
                  <span>Private</span>
                </div>
                <div className="studio-card-head">
                  <div>
                    <span className="mono">One base resume / one role</span>
                    <h2>{loading ? "Tailoring the resume" : "Build the match"}</h2>
                  </div>
                  <span className={`studio-status ${loading ? "working" : "idle"}`}>
                    {loading ? "Working" : "Start"}
                  </span>
                </div>

                <div className="studio-tabs">
                  <button
                    type="button"
                    className={mode === "upload" ? "is-active" : ""}
                    onClick={() => setMode("upload")}
                  >
                    Upload resume
                  </button>
                  <button
                    type="button"
                    className={mode === "paste" ? "is-active" : ""}
                    onClick={() => setMode("paste")}
                  >
                    Paste text
                  </button>
                </div>

                {mode === "upload" ? (
                  <label
                    className={`dropzone ${file ? "has-file" : ""}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      pickFile(event.dataTransfer.files?.[0] || null);
                    }}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.docx,.doc,.txt,.md,.markdown,.rtf"
                      onChange={(event) => pickFile(event.target.files?.[0] || null)}
                    />
                    <span className="drop-icon">
                      {file ? <FileText size={20} /> : <UploadCloud size={20} />}
                    </span>
                    <strong>{file ? file.name : "Drop your base resume"}</strong>
                    <span>PDF, DOCX, TXT or MD · up to 8 MB</span>
                  </label>
                ) : (
                  <textarea
                    className="resume-paste"
                    value={pasted}
                    onChange={(event) => setPasted(event.target.value)}
                    placeholder="Paste your base resume text here — experience, skills, projects, education…"
                  />
                )}

                <div className="resume-form-stack">
                  <label className="field">
                    <span>Job description</span>
                    <textarea
                      value={jobDescription}
                      onChange={(event) => setJobDescription(event.target.value)}
                      placeholder="Paste the full job description here. The builder uses the real requirements, not just the title."
                      rows={7}
                    />
                    {(jdMatchesProject || jdLooksThin) && (
                      <span className="resume-field-warning">
                        <AlertCircle size={12} />
                        {jdMatchesProject
                          ? "This looks like your project notes, not the job description. Paste the full JD so keywords and gaps can be scored."
                          : "This doesn’t look like a full JD. Add responsibilities, requirements and preferred skills for a useful match score."}
                      </span>
                    )}
                  </label>

                  <div className="field-row">
                    <label className="field">
                      <span>Target role</span>
                      <input
                        value={targetRole}
                        onChange={(event) => setTargetRole(event.target.value)}
                        placeholder="Optional — inferred from JD"
                      />
                    </label>
                    <label className="field">
                      <span>Company</span>
                      <input
                        value={company}
                        onChange={(event) => setCompany(event.target.value)}
                        placeholder="Optional"
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>GitHub profile · optional</span>
                    <input
                      value={github}
                      onChange={(event) => {
                        setGithub(event.target.value);
                        try {
                          localStorage.setItem(GITHUB_KEY, event.target.value);
                        } catch {
                          /* ignore */
                        }
                      }}
                      placeholder="github.com/you"
                    />
                    <span className="resume-field-hint">
                      Public repos are ranked against this JD and suggested after the build.
                    </span>
                  </label>

                  <div className="resume-project-box">
                    <div className="resume-project-head">
                      <span>
                        <Briefcase size={14} /> Latest project
                      </span>
                      <em>Optional</em>
                    </div>
                    <div className="field-row">
                      <label className="field">
                        <span>Project name</span>
                        <input
                          value={latestProjectName}
                          onChange={(event) => setLatestProjectName(event.target.value)}
                          placeholder="e.g. Autonomous DevOps AI Agent"
                        />
                      </label>
                      <label className="field">
                        <span>Tech used</span>
                        <input
                          value={latestProjectTech}
                          onChange={(event) => setLatestProjectTech(event.target.value)}
                          placeholder="Python, LangChain, AWS, Docker"
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>One-line project description</span>
                      <input
                        value={latestProjectDescription}
                        onChange={(event) => setLatestProjectDescription(event.target.value)}
                        placeholder="What it is and who it is for"
                      />
                    </label>
                    <label className="field">
                      <span>Project details (problem, architecture, key features, results)</span>
                      <textarea
                        value={latestProjectDetails}
                        onChange={(event) => setLatestProjectDetails(event.target.value)}
                        rows={4}
                        placeholder="One fact per line. Problem, architecture, key features, tools, results. Richer input gives richer bullets."
                      />
                    </label>
                    <label className="field">
                      <span>Live link</span>
                      <input
                        value={latestProjectLink}
                        onChange={(event) => setLatestProjectLink(event.target.value)}
                        placeholder="https://github.com/you/project or a live demo URL"
                      />
                    </label>
                  </div>

                  {mode === "paste" && (
                    <button type="button" className="resume-sample" onClick={() => void loadSampleResume()}>
                      <Wand2 size={13} /> Load the sample resume
                    </button>
                  )}
                </div>

                {warning && <p className="studio-warning">{warning}</p>}
                {error && (
                  <p className="studio-error">
                    <AlertCircle size={14} /> {error}
                  </p>
                )}

                <button
                  className="btn btn-accent btn-lg studio-analyze"
                  onClick={() => void run()}
                  disabled={loading || !canBuild}
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="spin" /> Tailoring…
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} /> Build tailored resume
                    </>
                  )}
                </button>
                <p className="studio-fine">
                  Only true evidence from your base resume and project notes is used. Missing JD
                  requirements are shown as gaps instead of being added as claims.
                </p>
              </div>
            </div>
          </div>
        </section>

        {result && resumeView && (
          <section className="resume-result" ref={resultRef}>
            <div className="shell">
              <div className="resume-result-head">
                <div>
                  <span className="eyebrow">
                    <span className="eyebrow-num">Result</span> Tailored resume
                  </span>
                  <h2 className="display">
                    Ready for <em>{resumeView.target.role || "the role"}.</em>
                  </h2>
                  <p>
                    {result.meta.jdKeywords === 0
                      ? "No known JD keywords found"
                      : `${resumeView.target.atsScore}% job-keyword coverage`} ·{" "}
                    {result.meta.llm ? "AI tailored" : "deterministic fallback"} · ATS Classic
                    template · {result.meta.seconds}s
                  </p>
                  {!result.meta.llm && (
                    <p className="studio-warning">
                      No AI model was available. Add a free <b>GEMINI_API_KEY</b> (Google AI
                      Studio) or OpenRouter credits, then rebuild for a tailored resume.
                    </p>
                  )}
                  {result.meta.jdKeywords === 0 && (
                    <p className="resume-result-warning">
                      <AlertCircle size={13} /> Paste the full job description to get a real ATS score and keyword gaps.
                    </p>
                  )}
                  {resumeView.experience.length === 0 && (
                    <p className="resume-result-warning">
                      No formal experience section found. Your projects are doing the work — use Customise to add an internship or practical experience.
                    </p>
                  )}
                </div>
                <div className="resume-result-actions">
                  <button
                    className={editMode ? "btn btn-accent" : "btn btn-ghost"}
                    onClick={() => setEditMode((value) => !value)}
                  >
                    <Wand2 size={14} /> {editMode ? "Done editing" : "Customise"}
                  </button>
                  <button className="btn btn-ghost" onClick={() => void copyText()}>
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={downloadText}
                    disabled={pdfBusy}
                  >
                    <Download size={14} /> Download .txt
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => printOnePage("required")}
                    disabled={pdfBusy}
                  >
                    {pdfBusy ? (
                      <Loader2 className="spin" size={14} />
                    ) : (
                      <Download size={14} />
                    )}
                    Download 1-Page Skills PDF
                  </button>
                  <button
                    className="btn btn-accent"
                    onClick={() => printOnePage("all")}
                    disabled={pdfBusy}
                    title="Clean, selectable PDF with no browser headers or footers"
                  >
                    {pdfBusy ? (
                      <Loader2 className="spin" size={14} />
                    ) : (
                      <Download size={14} />
                    )}
                    {pdfBusy ? "Preparing PDF…" : "Download PDF"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => void saveVersion()}
                    disabled={versionBusy}
                  >
                    {versionBusy ? (
                      <Loader2 className="spin" size={14} />
                    ) : (
                      <FileText size={14} />
                    )}
                    Save version
                  </button>
                  <button className="btn btn-ghost" onClick={reset}>
                    Start over
                  </button>
                  <span className="resume-pdf-hint">
                    Text-based PDF, no browser headers/footers. If you print manually,
                    turn off “Headers and footers”.
                  </span>
                </div>
              </div>

              <section className="resume-github">
                <div className="resume-github-head">
                  <div>
                    <span className="mono">
                      <GitBranch size={12} /> GitHub profile
                    </span>
                    <h3>Recommend a project from your repos</h3>
                    <p>
                      Your public repositories are ranked against this job description. Tick
                      one to add it to the resume — review the bullets before sending.
                    </p>
                  </div>
                  <form
                    className="resume-github-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void loadGithubProjects();
                    }}
                  >
                    <input
                      value={github}
                      onChange={(event) => {
                        setGithub(event.target.value);
                        try {
                          localStorage.setItem(GITHUB_KEY, event.target.value);
                        } catch {
                          /* ignore */
                        }
                      }}
                      placeholder="github.com/you"
                    />
                    <button
                      className="btn btn-ghost"
                      type="submit"
                      disabled={githubBusy || !github.trim()}
                    >
                      {githubBusy ? (
                        <Loader2 className="spin" size={14} />
                      ) : (
                        <GitBranch size={14} />
                      )}
                      Find projects
                    </button>
                  </form>
                </div>

                {githubError && (
                  <p className="resume-github-error">
                    <AlertCircle size={13} /> {githubError}
                  </p>
                )}
                {githubNote && !githubError && (
                  <p className="resume-github-note">{githubNote}</p>
                )}

                {githubProjects.length > 0 && (
                  <div className="resume-github-list">
                    {githubProjects.map((repo) => {
                      const selected = Boolean(
                        editedResume?.projects.some(
                          (project) =>
                            project.link.toLowerCase() === repo.url.toLowerCase(),
                        ),
                      );
                      return (
                        <div
                          className={`resume-github-item ${selected ? "is-selected" : ""}`}
                          key={repo.url}
                        >
                          <label>
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleGithubProject(repo)}
                            />
                            <span className="resume-github-copy">
                              <span className="resume-github-title">
                                <strong>{repo.name}</strong>
                                {repo.best && <em>Best match</em>}
                              </span>
                              <span className="resume-github-desc">
                                {repo.description || "No repository description."}
                              </span>
                              <span className="resume-github-meta">
                                {repo.language || "Code"} · ★ {repo.stars} · {repo.reason}
                              </span>
                            </span>
                          </label>
                          <a
                            href={repo.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            aria-label={`Open ${repo.name}`}
                          >
                            <ArrowUpRight size={13} />
                          </a>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {editMode && editedResume && (
                <div className="resume-edit-panel">
                  <div className="resume-edit-head">
                    <div>
                      <span className="mono">Customise</span>
                      <h3>Shape the final resume</h3>
                    </div>
                    <button className="btn btn-accent" onClick={() => setEditMode(false)}>
                      <Check size={14} /> Done editing
                    </button>
                  </div>

                  <div className="resume-edit-grid">
                    <label className="field">
                      <span>Headline</span>
                      <input
                        value={editedResume.headline}
                        onChange={(event) =>
                          patchResume({ headline: event.target.value })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Professional summary</span>
                      <textarea
                        value={editedResume.summary}
                        onChange={(event) =>
                          patchResume({ summary: event.target.value })
                        }
                        rows={5}
                      />
                    </label>
                  </div>

                  <div className="resume-edit-skills">
                    <div className="resume-edit-skills-head">
                      <div>
                        <strong>Core skills</strong>
                        <p>Remove anything you cannot defend in an interview.</p>
                      </div>
                      <span>{editedResume.coreSkills.length} skills</span>
                    </div>
                    <div className="resume-edit-skill-list">
                      {editedResume.coreSkills.map((skill) => (
                        <span key={skill}>
                          {skill}
                          <button
                            type="button"
                            aria-label={`Remove ${skill}`}
                            onClick={() => removeSkill(skill)}
                          >
                            <Trash2 size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="resume-add-skill">
                      <input
                        value={skillDraft}
                        onChange={(event) => setSkillDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addSkill(skillDraft);
                          }
                        }}
                        placeholder="Add a skill you actually have…"
                      />
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => addSkill(skillDraft)}
                        disabled={!skillDraft.trim()}
                      >
                        <Plus size={14} /> Add skill
                      </button>
                    </div>
                    {editedResume.missingKeywords.length > 0 && (
                      <div className="resume-missing-add">
                        <span>JD keywords missing from your evidence — add only if true:</span>
                        <div>
                          {editedResume.missingKeywords.map((keyword) => (
                            <button
                              type="button"
                              key={keyword}
                              onClick={() => addSkill(keyword)}
                            >
                              <Plus size={11} /> {keyword}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="resume-edit-section">
                    <div className="resume-edit-section-head">
                      <div>
                        <strong>Experience &amp; internships</strong>
                        <p>No job history? Add an internship, freelance project or practical role.</p>
                      </div>
                      <button className="btn btn-ghost" type="button" onClick={addExperience}>
                        <Plus size={14} /> Add experience
                      </button>
                    </div>
                    {editedResume.experience.length === 0 && (
                      <p className="resume-edit-empty">
                        No experience section yet. Add your internship, training or project-based role here.
                      </p>
                    )}
                    {editedResume.experience.map((role, index) => (
                      <div className="resume-edit-item" key={`${role.company}-${index}`}>
                        <div className="resume-edit-item-head">
                          <strong>{role.role || "Experience"}</strong>
                          <button
                            type="button"
                            onClick={() => removeExperience(index)}
                            aria-label={`Remove ${role.role || "experience"}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="resume-edit-role-grid">
                          <label className="field">
                            <span>Role</span>
                            <input
                              value={role.role}
                              onChange={(event) =>
                                updateExperienceField(index, { role: event.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span>Company / programme</span>
                            <input
                              value={role.company}
                              onChange={(event) =>
                                updateExperienceField(index, { company: event.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span>Period</span>
                            <input
                              value={role.period}
                              onChange={(event) =>
                                updateExperienceField(index, { period: event.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span>Location</span>
                            <input
                              value={role.location}
                              onChange={(event) =>
                                updateExperienceField(index, { location: event.target.value })
                              }
                            />
                          </label>
                        </div>
                        <label className="field">
                          <span>Bullets · one per line</span>
                          <textarea
                            value={role.bullets.join("\n")}
                            onChange={(event) =>
                              updateRoleBullets(index, event.target.value)
                            }
                            rows={4}
                          />
                        </label>
                      </div>
                    ))}
                  </div>

                  <div className="resume-edit-section">
                    <div className="resume-edit-section-head">
                      <div>
                        <strong>Projects</strong>
                        <p>Keep the ones that support this role. Add new ones if needed.</p>
                      </div>
                      <button className="btn btn-ghost" type="button" onClick={addProject}>
                        <Plus size={14} /> Add project
                      </button>
                    </div>
                    {editedResume.projects.map((project, index) => (
                      <div className="resume-edit-item" key={`${project.name}-${index}`}>
                        <div className="resume-edit-item-head">
                          <strong>{project.name || "Project"}</strong>
                          <button
                            type="button"
                            onClick={() => removeProject(index)}
                            aria-label={`Remove ${project.name || "project"}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="resume-edit-role-grid">
                          <label className="field">
                            <span>Project name</span>
                            <input
                              value={project.name}
                              onChange={(event) =>
                                updateProjectField(index, { name: event.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span>Tech · comma separated</span>
                            <input
                              value={project.tech.join(", ")}
                              onChange={(event) =>
                                updateProjectField(index, {
                                  tech: event.target.value
                                    .split(",")
                                    .map((entry) => entry.trim())
                                    .filter(Boolean),
                                })
                              }
                            />
                          </label>
                        </div>
                        <label className="field">
                          <span>Live link</span>
                          <input
                            value={project.link}
                            onChange={(event) =>
                              updateProjectField(index, { link: event.target.value })
                            }
                            placeholder="https://github.com/you/project"
                          />
                        </label>
                        <label className="field">
                          <span>Bullets · one per line</span>
                          <textarea
                            value={project.bullets.join("\n")}
                            onChange={(event) =>
                              updateProjectBullets(index, event.target.value)
                            }
                            rows={4}
                          />
                        </label>
                      </div>
                    ))}
                  </div>

                  <div className="resume-edit-grid">
                    <label className="field">
                      <span>Education · one per line</span>
                      <textarea
                        value={editedResume.education.join("\n")}
                        onChange={(event) =>
                          patchResume({
                            education: event.target.value
                              .split("\n")
                              .map((line) => line.trim())
                              .filter(Boolean),
                          })
                        }
                        rows={4}
                      />
                    </label>
                    <label className="field">
                      <span>Certifications · one per line</span>
                      <textarea
                        value={editedResume.certifications.join("\n")}
                        onChange={(event) =>
                          patchResume({
                            certifications: event.target.value
                              .split("\n")
                              .map((line) => line.trim())
                              .filter(Boolean),
                          })
                        }
                        rows={4}
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="resume-result-grid">
                <ResumeSheet resume={resumeView} />

                <aside className="resume-side">
                  <section>
                    <h3>What changed</h3>
                    <ul className="resume-change-list">
                      {resumeView.changes.map((change) => (
                        <li key={change}>
                          <Check size={13} /> {change}
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section>
                    <h3>Matched keywords</h3>
                    <div className="resume-keywords is-matched">
                      {resumeView.matchedKeywords.length ? (
                        resumeView.matchedKeywords.map((keyword) => (
                          <span key={keyword}>{keyword}</span>
                        ))
                      ) : (
                        <p>No known keywords matched.</p>
                      )}
                    </div>
                  </section>

                  <section>
                    <h3>Gaps to address</h3>
                    <div className="resume-keywords is-missing">
                      {resumeView.missingKeywords.length ? (
                        resumeView.missingKeywords.map((keyword) => (
                          <span key={keyword}>{keyword}</span>
                        ))
                      ) : (
                        <p>No obvious keyword gaps.</p>
                      )}
                    </div>
                    <p className="resume-side-note">
                      Add these honestly only if you have real experience with them. They were not
                      inserted into the resume automatically.
                    </p>
                  </section>

                  <section className="resume-truth-card">
                    <ShieldCheckIcon />
                    <div>
                      <strong>Truth check</strong>
                      <p>
                        Review every line before sending. The builder selects and rewrites evidence
                        from your resume; it does not create employers, dates or credentials.
                      </p>
                    </div>
                  </section>
                </aside>
              </div>
            </div>
          </section>
        )}
      </main>

      {printVariants && (
        <div className="resume-measure" ref={skillsMeasureRef} aria-hidden="true">
          {printVariants.map((variant, index) => (
            <div className="resume-measure-item" key={index}>
              <ResumeSheet resume={variant.resume} fit={variant.fit} onepage measure />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ShieldCheckIcon() {
  return (
    <span className="resume-truth-icon" aria-hidden="true">
      <Lock size={15} />
    </span>
  );
}
