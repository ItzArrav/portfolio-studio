import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Lock,
  Plus,
  Printer,
  Sparkles,
  Target,
  Trash2,
  UploadCloud,
  Wand2,
} from "lucide-react";
import type { ResumeBuildResponse, TailoredResume } from "../shared/resume";
import {
  buildResume,
} from "../lib/api";
import "./StudioPage.css";
import "./StudioPro.css";
import "./JobsPage.css";
import "./ResumeBuilder.css";
import AccountMenu from "../components/AccountMenu";
import StudioExtras from "../components/StudioExtras";

const LAST_RESULT_KEY = "portfolio-resume-last";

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

function ResumeSheet({ resume }: { resume: TailoredResume }) {
  const contact = [
    resume.header.email,
    resume.header.phone,
    resume.header.location,
    ...resume.header.links.map((link) => link.url),
  ].filter(Boolean);

  return (
    <article className="resume-sheet" aria-label="Tailored resume preview">
      <header className="resume-sheet-head">
        <div>
          <h2>{resume.header.name}</h2>
          <p className="resume-sheet-headline">{resume.headline}</p>
          <p className="resume-sheet-contact">{contact.join("  ·  ")}</p>
        </div>
        <span className="resume-sheet-date">Prepared {formatDate()}</span>
      </header>

      {resume.target.role && (
        <p className="resume-sheet-target">
          <Target size={13} />
          Tailored for {resume.target.role}
          {resume.target.company ? ` at ${resume.target.company}` : ""}
        </p>
      )}

      {resume.summary && (
        <section className="resume-sheet-section">
          <h3>Summary</h3>
          <p>{resume.summary}</p>
        </section>
      )}

      {resume.coreSkills.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Core skills</h3>
          <div className="resume-sheet-skills">
            {resume.coreSkills.map((skill) => (
              <span key={skill}>{skill}</span>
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
                    <strong>{role.role}</strong>
                    {role.company && <span>{role.company}</span>}
                  </div>
                  <em>
                    {role.period}
                    {role.location ? ` · ${role.location}` : ""}
                  </em>
                </div>
                <ul>
                  {role.bullets.map((bullet, bulletIndex) => (
                    <li key={bulletIndex}>{bullet}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {resume.projects.length > 0 && (
        <section className="resume-sheet-section">
          <h3>Projects</h3>
          <div className="resume-sheet-roles">
            {resume.projects.map((project, index) => (
              <div className="resume-sheet-role" key={`${project.name}-${index}`}>
                <div className="resume-sheet-role-head">
                  <div>
                    <strong>{project.name}</strong>
                    {project.tech.length > 0 && <span>{project.tech.join(" · ")}</span>}
                  </div>
                  {project.link && (
                    <em className="resume-sheet-link">{project.link.replace(/^https?:\/\//, "")}</em>
                  )}
                </div>
                <ul>
                  {project.bullets.map((bullet, bulletIndex) => (
                    <li key={bulletIndex}>{bullet}</li>
                  ))}
                </ul>
              </div>
            ))}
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
  const [latestProjectLink, setLatestProjectLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<ResumeBuildResponse | null>(null);
  const [editedResume, setEditedResume] = useState<TailoredResume | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [skillDraft, setSkillDraft] = useState("");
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
      }
    } catch {
      /* ignore malformed saved output */
    }
  }, []);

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

  function addProject() {
    if (!editedResume) return;
    commitResume({
      ...editedResume,
      projects: [
        ...editedResume.projects,
        {
          name: "Project name",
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
    link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-taplink.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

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

      <header className="studio-nav">
        <div className="shell studio-nav-inner">
          <Link to="/studio" className="brand">
            <span className="brand-mark">
              <span className="brand-mark-core" />
            </span>
            <span className="brand-name">
              Resume <span className="brand-thin">Builder</span>
            </span>
          </Link>
          <div className="studio-nav-actions">
            <AccountMenu />
            <Link to="/studio" className="studio-cv-nav">
              Job search
            </Link>
            <StudioExtras current="resume" />
            <a className="studio-live-link" href="/portfolio">
              View portfolio <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      </header>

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
                  <ArrowLeft size={13} /> Portfolio Studio
                </Link>
                <Link to="/studio/jobs" className="cv-back">
                  Job Search <ArrowRight size={13} />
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
                      <span>What did you build?</span>
                      <textarea
                        value={latestProjectDetails}
                        onChange={(event) => setLatestProjectDetails(event.target.value)}
                        rows={3}
                        placeholder="One bullet per line. What it does, scale, impact, your specific contribution."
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
                      : `${resumeView.target.atsScore}% job-keyword coverage`} · {result.meta.llm ? "AI tailored" : "deterministic fallback"} ·{" "}
                    {result.meta.seconds}s
                  </p>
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
                  <button className="btn btn-ghost" onClick={downloadText}>
                    <Download size={14} /> Download
                  </button>
                  <button className="btn btn-accent" onClick={() => window.print()}>
                    <Printer size={14} /> Print / PDF
                  </button>
                  <button className="btn btn-ghost" onClick={reset}>
                    Start over
                  </button>
                </div>
              </div>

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
