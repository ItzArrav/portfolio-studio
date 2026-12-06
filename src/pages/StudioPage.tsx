import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Brain,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Inbox,
  Layers,
  Mail,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  Rocket,
  X,
  ShieldCheck,
  UploadCloud,
  Wand2,
} from "lucide-react";
import "./StudioPage.css";
import AccountMenu from "../components/AccountMenu";
import LogoMark from "../components/LogoMark";
import StudioExtras from "../components/StudioExtras";
import "./StudioPro.css";
import type { PortfolioTemplate, PublicProfile, StudioProfile, Theme } from "../shared/profile";
import { PORTFOLIO_TEMPLATES, THEMES, THEME_META } from "../shared/profile";
import { DOMAIN_OPTIONS, focusOf } from "../lib/domain";
import {
  analyzeResume,
  fetchLeads,
  fetchProfile,
  fetchSite,
  type Lead,
  publishProfile,
  updateProfile,
} from "../lib/api";

type Stage = "idle" | "working" | "ready" | "published";

const STEPS = [
  { at: 0, title: "Reading the file", detail: "Text extracted, cleaned and kept intact" },
  { at: 20, title: "Finding the spine", detail: "Chunked into passages, then embedded" },
  { at: 38, title: "Building the index", detail: "A LangChain vector store, ready to retrieve" },
  { at: 56, title: "Reading the career", detail: "Roles, tools, proof points and direction" },
  { at: 74, title: "Writing the site", detail: "Grounded copy, never invented experience" },
  { at: 88, title: "Setting the type", detail: "Layout, accent and a role-specific 3D scene" },
];

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div className="bar">
      <div className="bar-head">
        <span>{label}</span>
        <span className="mono">{value}</span>
      </div>
      <div className="bar-track">
        <span style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

export default function StudioPage() {
  const [site, setSite] = useState<PublicProfile | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState("");
  const [direction, setDirection] = useState("");
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState<StudioProfile | null>(null);
  const [meta, setMeta] = useState<{ seconds: number; chunks: number; llm: boolean } | null>(null);
  const [slug, setSlug] = useState("");
  const [theme, setTheme] = useState<Theme>("ember");
  const [template, setTemplate] = useState<PortfolioTemplate>("editorial");
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState({ name: "", headline: "", email: "", availability: "" });
  const [saving, setSaving] = useState(false);
  const [draftBanner, setDraftBanner] = useState<StudioProfile | null>(null);
  const [leadsOpen, setLeadsOpen] = useState(false);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadsError, setLeadsError] = useState("");
  const [leadsLoading, setLeadsLoading] = useState(false);
  const intervalRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchSite()
      .then((r) => setSite(r.profile))
      .catch(() => {});
    try {
      const raw = localStorage.getItem("portfolio-studio-last");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.slug) {
          fetchProfile(parsed.slug)
            .then((p) => {
              if (!p.published) setDraftBanner(p);
              else setSite(p);
            })
            .catch(() => {});
        }
      }
    } catch {
      /* ignore */
    }
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (stage !== "working") return;
    setProgress(2);
    setStepIndex(0);
    intervalRef.current = window.setInterval(() => {
      setProgress((p) => {
        const next = Math.min(91, p + Math.random() * 6 + 2.5);
        const idx = STEPS.reduce((acc, s, i) => (next >= s.at ? i : acc), 0);
        setStepIndex(idx);
        return next;
      });
    }, 850);
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, [stage]);

  const canAnalyze = useMemo(
    () => (mode === "upload" ? Boolean(file) : pasted.trim().length > 120),
    [mode, file, pasted],
  );

  function pickFile(f: File | null) {
    if (!f) return;
    setWarning("");
    const ext = f.name.split(".").pop()?.toLowerCase() || "";
    if (!["pdf", "docx", "doc", "txt", "md", "rtf"].includes(ext)) {
      setWarning("Use a PDF, DOCX, TXT or MD file.");
      return;
    }
    if (f.size > 8 * 1024 * 1024) {
      setWarning("That file is over 8 MB. Try a smaller version.");
      return;
    }
    setFile(f);
  }

  async function openLeads() {
    setLeadsOpen(true);
    setLeadsLoading(true);
    setLeadsError("");
    try {
      setLeads(await fetchLeads());
    } catch (err) {
      setLeadsError((err as Error).message);
    } finally {
      setLeadsLoading(false);
    }
  }

  async function loadSample() {
    setWarning("");
    try {
      const res = await fetch("/sample-resume.txt");
      const text = await res.text();
      setPasted(text);
      setMode("paste");
    } catch {
      setWarning("Sample unavailable — upload your own resume.");
    }
  }

  async function analyze() {
    setError("");
    setWarning("");
    setStage("working");
    setPublishedUrl("");
    try {
      const res = await analyzeResume({
        file: mode === "upload" ? file || undefined : undefined,
        text: mode === "paste" ? pasted : undefined,
        direction: direction || undefined,
      });
      setResult(res.profile);
      setMeta(res.meta);
      setSlug(res.profile.slug);
      setTheme(res.profile.theme);
      setTemplate(res.profile.template || "editorial");
      setEdit({
        name: res.profile.identity.name,
        headline: res.profile.identity.headline,
        email: res.profile.identity.email,
        availability: res.profile.availability,
      });
      setProgress(100);
      setStepIndex(STEPS.length - 1);
      try {
        localStorage.setItem(
          "portfolio-studio-last",
          JSON.stringify({ id: res.profile.id, slug: res.profile.slug }),
        );
      } catch {
        /* ignore */
      }
      await new Promise((r) => setTimeout(r, 550));
      setStage("ready");
    } catch (err) {
      setError((err as Error).message);
      setStage("idle");
      setProgress(0);
    }
  }

  async function publish() {
    if (!result) return;
    setPublishing(true);
    setError("");
    try {
      const res = await publishProfile({
        id: result.id,
        slug: slug.trim() || result.slug,
        theme,
        template,
        setAsHome: true,
      });
      setResult(res.profile);
      setPublishedUrl(res.url);
      setSite(res.profile);
      setStage("published");
      try {
        localStorage.setItem(
          "portfolio-studio-last",
          JSON.stringify({ id: res.profile.id, slug: res.profile.slug }),
        );
      } catch {
        /* ignore */
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPublishing(false);
    }
  }

  async function saveEdits() {
    if (!result) return;
    setSaving(true);
    setError("");
    try {
      const updated = await updateProfile(result.id, edit);
      setResult(updated);
      setSite((s) => (s?.id === updated.id ? updated : s));
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(publishedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  }

  function resetAll() {
    setStage("idle");
    setResult(null);
    setFile(null);
    setPasted("");
    setDirection("");
    setProgress(0);
    setMeta(null);
    setPublishedUrl("");
    setError("");
    setDraftBanner(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const step = STEPS[stepIndex];
  const liveLink = site ? `/p/${site.slug}` : "/p/demo";
  const miniTheme = THEME_META[theme];

  return (
    <div className="studio-root studio-v2 studio-v3" data-theme="ember">
      <div className="grain" aria-hidden="true" />

      <header className="studio-nav">
        <div className="shell studio-nav-inner">
          <Link to="/studio" className="brand">
            <LogoMark />
            <span className="brand-name">
              Portfolio <span className="brand-thin">Studio</span>
            </span>
          </Link>
          <div className="studio-nav-actions">
            <AccountMenu />
            <Link to="/studio" className="studio-cv-nav">
              Job search
            </Link>
            <StudioExtras current="portfolio" />
            <button className="studio-inbox-btn" onClick={openLeads}>
              <Inbox size={14} /> Client briefs
            </button>
            <a className="text-link studio-live-link" href={liveLink}>
              {site && !site.demo ? "View live portfolio" : "View sample portfolio"}{" "}
              <ArrowUpRight size={15} />
            </a>
            <Link to="/portfolio" className="btn btn-ghost">
              The portfolio
            </Link>
          </div>
        </div>
      </header>

      <div className="studio-ticker">
        <div className="shell">
          <span>Private workshop</span>
          <span>LangChain / RAG</span>
          <span>Role-specific 3D</span>
          <span>Edition 2026</span>
        </div>
      </div>

      <main>
        <section className="studio-hero">
          <div className="hero-atmosphere" aria-hidden="true">
            <div className="hero-glow hero-glow-a" />
            <div className="hero-glow hero-glow-b" />
            <div className="hero-lines" />
          </div>
          <div className="shell studio-hero-grid">
            <div className="studio-copy">
              <span className="studio-kicker">
                <span className="studio-kicker-index">Portfolio Studio</span>
                <span>Resume to 3D</span>
                <span className="studio-kicker-rule" />
                <span>2026</span>
              </span>
              <h1 className="display studio-title">
                Resume in.
                <br />
                Portfolio <em>out.</em>
              </h1>
              <p className="studio-lede">
                One upload. We read the experience, find the specialisation and build the 3D site
                around it — cloud, AI, design, or whatever the work actually says. No templates, no
                invented metrics.
              </p>

              <ol className="studio-manifest">
                <li>
                  <span>01</span>
                  <div>
                    <strong>Intake</strong>
                    <em>PDF, DOCX or plain text</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>02</span>
                  <div>
                    <strong>Reading</strong>
                    <em>Parse, embed, understand</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>03</span>
                  <div>
                    <strong>Direction</strong>
                    <em>Role-specific copy and 3D</em>
                  </div>
                  <i>→</i>
                </li>
                <li>
                  <span>04</span>
                  <div>
                    <strong>Publish</strong>
                    <em>One link, AI twin included</em>
                  </div>
                  <i>↗</i>
                </li>
              </ol>

              <p className="studio-aside">
                <ShieldCheck size={13} />
                The resume stays server-side. Only the portfolio and its AI twin are public.
              </p>

              {draftBanner && (
                <button
                  className="draft-banner"
                  onClick={() => {
                    setResult(draftBanner);
                    setSlug(draftBanner.slug);
                    setTheme(draftBanner.theme);
                    setTemplate(draftBanner.template || "editorial");
                    setEdit({
                      name: draftBanner.identity.name,
                      headline: draftBanner.identity.headline,
                      email: draftBanner.identity.email,
                      availability: draftBanner.availability,
                    });
                    setStage("ready");
                    setDraftBanner(null);
                  }}
                >
                  <RefreshCw size={15} />
                  Continue your unpublished draft: <strong>{draftBanner.identity.name}</strong>
                  <ArrowRight size={15} />
                </button>
              )}

              <Link to="/studio/resume" className="studio-cv-promo">
                <span className="mono">Resume Builder</span>
                <h3>Tailor your resume for a role.</h3>
                <p>
                  Paste a job description and your latest project. Get an ATS-aware resume that
                  brings the most relevant evidence forward — without inventing anything.
                </p>
                <span className="studio-cv-promo-link">
                  Open Resume Builder <ArrowUpRight size={13} />
                </span>
              </Link>

              <Link to="/studio/jobs" className="studio-cv-promo">
                <span className="mono">Job Search</span>
                <h3>Need your next role?</h3>
                <p>
                  Scan live roles from public job boards, rank the best matches against your resume
                  and prepare an application kit for each one.
                </p>
                <span className="studio-cv-promo-link">
                  Open Job Search <ArrowUpRight size={13} />
                </span>
              </Link>
            </div>

            <div className="studio-card-wrap">
              <div className="studio-card">
                <div className="studio-card-top">
                  <span>New portfolio</span>
                  <span>Private</span>
                </div>
                <div className="studio-card-head">
                  <div>
                    <span className="mono">Start here / one upload</span>
                    <h2>
                      {stage === "idle" && "Upload your resume"}
                      {stage === "working" && "Reading the resume"}
                      {stage === "ready" && "Review the draft"}
                      {stage === "published" && "You're live"}
                    </h2>
                  </div>
                  <span className={`studio-status ${stage}`}>
                    <span className="pulse-dot" />
                    {stage === "idle"
                      ? "New"
                      : stage === "working"
                        ? "Working"
                        : stage === "ready"
                          ? "Draft"
                          : "Live"}
                  </span>
                </div>

                {stage === "idle" && (
                  <>
                    <div className="studio-tabs">
                      <button
                        className={mode === "upload" ? "is-active" : ""}
                        onClick={() => setMode("upload")}
                      >
                        <UploadCloud size={15} /> Upload file
                      </button>
                      <button
                        className={mode === "paste" ? "is-active" : ""}
                        onClick={() => setMode("paste")}
                      >
                        <FileText size={15} /> Paste text
                      </button>
                    </div>

                    {mode === "upload" ? (
                      <>
                        <label
                          className={`dropzone ${drag ? "is-drag" : ""} ${file ? "has-file" : ""}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDrag(true);
                          }}
                          onDragLeave={() => setDrag(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDrag(false);
                            pickFile(e.dataTransfer.files?.[0] || null);
                          }}
                        >
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept=".pdf,.docx,.doc,.txt,.md,.rtf"
                            onChange={(e) => pickFile(e.target.files?.[0] || null)}
                          />
                          {file ? (
                            <>
                              <span className="drop-icon">
                                <FileText size={22} />
                              </span>
                              <strong>{file.name}</strong>
                              <span>{(file.size / 1024).toFixed(0)} KB · ready to read</span>
                              <em>click to replace</em>
                            </>
                          ) : (
                            <>
                              <span className="drop-icon">
                                <UploadCloud size={22} />
                              </span>
                              <strong>Drop the file here.</strong>
                              <span>PDF, DOCX, TXT or MD · 8 MB max</span>
                              <em>or choose from your desk</em>
                            </>
                          )}
                        </label>
                        <button className="sample-link" onClick={loadSample} type="button">
                          No file? Use the sample <ArrowRight size={13} />
                        </button>
                      </>
                    ) : (
                      <>
                        <textarea
                          className="resume-paste"
                          value={pasted}
                          onChange={(e) => setPasted(e.target.value)}
                          placeholder="Paste your resume text here — experience, skills, projects, education…"
                          rows={9}
                        />
                        <button className="sample-link" onClick={loadSample} type="button">
                          Load the sample resume <ArrowRight size={13} />
                        </button>
                      </>
                    )}

                    <label className="field direction-field">
                      <span>Positioning</span>
                      <select value={direction} onChange={(e) => setDirection(e.target.value)}>
                        <option value="">Auto-detect from resume (recommended)</option>
                        {DOMAIN_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <em className="direction-hint">
                        Auto picks the strongest specialisation — and the 3D scene, headings and
                        service copy follow it.
                      </em>
                    </label>

                    {warning && <p className="studio-warning">{warning}</p>}
                    {error && (
                      <p className="studio-error">
                        <AlertCircle size={15} /> {error}
                      </p>
                    )}

                    <button
                      className="btn btn-accent btn-lg studio-analyze"
                      onClick={analyze}
                      disabled={!canAnalyze}
                    >
                      <Wand2 size={17} />
                      Read the resume
                      <ArrowUpRight size={17} />
                    </button>
                    <p className="studio-fine">
                      <ShieldCheck size={13} /> Your resume is used to build the site and its AI twin.
                      It is not shown raw on the public page.
                    </p>
                  </>
                )}

                {stage === "working" && (
                  <div className="studio-progress">
                    <div className="progress-head">
                      <span className="mono">{Math.min(99, Math.round(progress))}%</span>
                      <span className="mono">LangChain pipeline</span>
                    </div>
                    <div className="progress-track">
                      <span style={{ width: `${progress}%` }} />
                    </div>
                    <div className="progress-current">
                      <Loader2 size={18} className="spin" />
                      <div>
                        <strong>{step.title}</strong>
                        <span>{step.detail}</span>
                      </div>
                    </div>
                    <ol className="progress-steps">
                      {STEPS.map((s, i) => (
                        <li
                          key={s.title}
                          className={i < stepIndex ? "is-done" : i === stepIndex ? "is-current" : ""}
                        >
                          <span className="step-dot">
                            {i < stepIndex ? <Check size={11} /> : <span />}
                          </span>
                          {s.title}
                        </li>
                      ))}
                    </ol>
                    <p className="studio-fine">
                      Usually 20–60 seconds. Keep this tab open while the model works.
                    </p>
                  </div>
                )}

                {stage === "ready" && result && (
                  <div className="studio-result">
                    <div className="result-head">
                      <div>
                        <span className="mono">Working proof / not public</span>
                        <h3>{result.identity.name}</h3>
                        <p>{result.identity.headline}</p>
                        <span className="result-focus">
                          {(() => {
                            const f = focusOf(result);
                            const Icon = f.icon;
                            return (
                              <>
                                <Icon size={12} /> {f.label}
                              </>
                            );
                          })()}
                        </span>
                      </div>
                      <div className="signal-block">
                        <span className="mono">Resume signal</span>
                        <strong>{result.analysis.ats}</strong>
                        <span className="mono">/ 100</span>
                      </div>
                    </div>

                    <div className="mini-site" data-theme={theme}>
                      <div className="mini-site-bg" aria-hidden="true">
                        <span style={{ background: miniTheme.orb }} />
                      </div>
                      <div className="mini-site-top">
                        <span className="mini-logo">✦</span>
                        <span className="mono">{result.identity.name}</span>
                        <span className="mini-hire">Hire me</span>
                      </div>
                      <h4>{result.identity.tagline.replace(/\*/g, "")}</h4>
                      <div className="mini-chips">
                        {result.skills.primary.slice(0, 4).map((s) => (
                          <span key={s}>{s}</span>
                        ))}
                      </div>
                      <div className="mini-foot">
                        <span>
                          <span className="pulse-dot" /> {result.availability}
                        </span>
                        <span className="mini-cta">Start a project ↗</span>
                      </div>
                    </div>

                    <div className="publish-row">
                      <label className="field">
                        <span>Your link</span>
                        <div className="slug-input">
                          <span>/p/</span>
                          <input
                            value={slug}
                            onChange={(e) =>
                              setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                            }
                            placeholder="your-name"
                            maxLength={40}
                          />
                        </div>
                      </label>
                      <div className="field">
                        <span>Accent</span>
                        <div className="theme-switch theme-switch-lg">
                          {THEMES.map((t) => (
                            <button
                              key={t}
                              className={`theme-dot ${theme === t ? "is-active" : ""}`}
                              style={{ "--dot": THEME_META[t].accent } as React.CSSProperties}
                              onClick={() => setTheme(t)}
                              aria-label={THEME_META[t].label}
                              title={THEME_META[t].label}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="template-picker">
                      <span className="template-label">Template</span>
                      <div className="template-options">
                        {PORTFOLIO_TEMPLATES.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            className={`template-option ${template === t.id ? "is-active" : ""}`}
                            onClick={() => {
                              setTemplate(t.id);
                              setResult((current) =>
                                current ? { ...current, template: t.id } : current,
                              );
                            }}
                          >
                            <strong>{t.name}</strong>
                            <span>{t.blurb}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="result-actions">
                      <button
                        className="btn btn-accent btn-lg"
                        onClick={publish}
                        disabled={publishing || slug.length < 4}
                      >
                        {publishing ? <Loader2 size={17} className="spin" /> : <Rocket size={17} />}
                        {publishing ? "Publishing…" : "Publish the site"}
                      </button>
                      <button className="btn btn-ghost" onClick={() => setEditing((v) => !v)}>
                        <Palette size={15} /> Adjust the basics
                      </button>
                    </div>

                    {editing && (
                      <div className="edit-panel">
                        <div className="field-row">
                          <label className="field">
                            <span>Name</span>
                            <input
                              value={edit.name}
                              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                            />
                          </label>
                          <label className="field">
                            <span>Headline</span>
                            <input
                              value={edit.headline}
                              onChange={(e) => setEdit({ ...edit, headline: e.target.value })}
                            />
                          </label>
                        </div>
                        <div className="field-row">
                          <label className="field">
                            <span>Email</span>
                            <input
                              value={edit.email}
                              onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                            />
                          </label>
                          <label className="field">
                            <span>Availability</span>
                            <input
                              value={edit.availability}
                              onChange={(e) => setEdit({ ...edit, availability: e.target.value })}
                            />
                          </label>
                        </div>
                        <button className="btn btn-ghost" onClick={saveEdits} disabled={saving}>
                          {saving ? "Saving…" : "Save changes"} <Check size={15} />
                        </button>
                      </div>
                    )}

                    {error && (
                      <p className="studio-error">
                        <AlertCircle size={15} /> {error}
                      </p>
                    )}

                    <div className="analysis-panel">
                      <div className="analysis-head">
                        <div>
                          <span className="eyebrow">
                            <Brain size={13} /> Resume analysis
                          </span>
                          <h4>What the reading found</h4>
                        </div>
                        <span className="mono">
                          {meta?.chunks ?? result.source.chunks} passages ·{" "}
                          {meta?.llm === false ? "local mode" : "RAG"}
                        </span>
                      </div>
                      <div className="analysis-grid">
                        <div className="analysis-bars">
                          {result.analysis.scores.map((s) => (
                            <Bar key={s.label} label={s.label} value={s.value} />
                          ))}
                        </div>
                        <div className="analysis-side">
                          <span className="fact-label">Detected stack</span>
                          <div className="analysis-tags">
                            {result.analysis.matchedKeywords.slice(0, 10).map((k) => (
                              <span key={k} className="tech">
                                {k}
                              </span>
                            ))}
                          </div>
                          <span className="fact-label">Direction</span>
                          <p className="analysis-roles">
                            {focusOf(result).label} · {focusOf(result).keywords.slice(0, 3).join(", ")}
                          </p>
                          <span className="fact-label">Read as</span>
                          <p className="analysis-roles">{result.roles.slice(0, 3).join(" · ")}</p>
                        </div>
                      </div>
                      <ul className="analysis-tips">
                        {result.analysis.suggestions.slice(0, 4).map((s) => (
                          <li key={s}>
                            <ArrowRight size={13} /> {s}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}

                {stage === "published" && result && (
                  <div className="publish-success">
                    <span className="success-burst">
                      <Rocket size={26} />
                    </span>
                    <h3>It's live.</h3>
                    <p>
                      Put this link on proposals, in your bio, wherever the work gets discussed.
                      The AI twin is already reading the resume.
                    </p>
                    <div className="published-url">
                      <span>{publishedUrl}</span>
                      <button onClick={copyUrl} aria-label="Copy link">
                        {copied ? <Check size={15} /> : <Copy size={15} />}
                      </button>
                    </div>
                    <div className="published-actions">
                      <a className="btn btn-accent" href={`/p/${result.slug}`}>
                        Open the site <ExternalLink size={15} />
                      </a>
                      <button className="btn btn-ghost" onClick={resetAll}>
                        New intake <RefreshCw size={15} />
                      </button>
                    </div>
                    <div className="published-foot">
                      <span>
                        <Check size={14} /> Set as your homepage at {window.location.host}
                      </span>
                      <span>
                        <Check size={14} /> AI twin trained on {result.source.chunks} passages
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="studio-strip">
          <div className="shell">
            <span className="eyebrow">How it works</span>
            <div className="pipeline">
              {[
                { n: "01", title: "Intake", detail: "PDF / DOCX → clean text", icon: FileText },
                { n: "02", title: "Read", detail: "Chunk + embed the experience", icon: Layers },
                { n: "03", title: "Index", detail: "A vector store that can answer", icon: Brain },
                { n: "04", title: "Direct", detail: "Detect the role, set the scene", icon: Wand2 },
                { n: "05", title: "Publish", detail: "3D site + grounded AI twin", icon: Rocket },
              ].map((s) => (
                <div className="pipeline-step" key={s.n}>
                  <span className="pipeline-icon">
                    <s.icon size={18} />
                  </span>
                  <span className="mono">{s.n}</span>
                  <strong>{s.title}</strong>
                  <span>{s.detail}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="studio-explain shell">
          <div className="explain-card">
            <span className="eyebrow">
              <ShieldCheck size={13} /> Why it holds up
            </span>
            <h2 className="display">
              The model is not the author.
              <br />
              <em>The resume is.</em>
            </h2>
            <div className="explain-grid">
              <div>
                <h3>01 / Structured extraction</h3>
                <p>
                  The model is constrained to a schema and told never to invent employers, dates or
                  metrics. Missing sections stay empty instead of being filled with fluff.
                </p>
              </div>
              <div>
                <h3>02 / Real retrieval</h3>
                <p>
                  Your resume is split, embedded and stored as vectors. The AI twin retrieves the
                  passages it needs before answering — so it can cite where an answer came from.
                </p>
              </div>
              <div>
                <h3>03 / You stay in control</h3>
                <p>
                  Review the analysis, edit the basics, choose the accent and publish a link you
                  actually want on your proposals.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {leadsOpen && (
        <div className="leads-overlay" onClick={() => setLeadsOpen(false)}>
          <div className="leads-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Client briefs">
            <header className="leads-head">
              <div>
                <span className="eyebrow">
                  <Inbox size={13} /> Inbox
                </span>
                <h2>Client briefs</h2>
              </div>
              <button className="icon-btn" onClick={() => setLeadsOpen(false)} aria-label="Close inbox">
                <X size={17} />
              </button>
            </header>
            <div className="leads-body">
              {leadsLoading && <p className="leads-empty">Loading briefs…</p>}
              {leadsError && <p className="studio-error">{leadsError}</p>}
              {!leadsLoading && !leadsError && leads.length === 0 && (
                <div className="leads-empty">
                  <Inbox size={26} />
                  <h3>No briefs yet.</h3>
                  <p>When a client sends the contact form on your portfolio, it lands here.</p>
                </div>
              )}
              {leads.map((lead) => (
                <article className="lead-card" key={lead.id}>
                  <div className="lead-card-head">
                    <div>
                      <strong>{lead.name}</strong>
                      <a href={`mailto:${lead.email}`}>
                        <Mail size={12} /> {lead.email}
                      </a>
                    </div>
                    <span className="mono">
                      {new Date(lead.createdAt).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                  <p>{lead.message}</p>
                  <div className="lead-card-foot">
                    <span>{lead.budget || "Budget not specified"}</span>
                    <span className="mono">/p/{lead.slug}</span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}

      <footer className="studio-footer">
        <div className="shell">
          <span>Portfolio Studio · built with LangChain, RAG and Three.js</span>
          <a href={liveLink}>
            {site && !site.demo ? "See the live portfolio" : "See the sample portfolio"}{" "}
            <ArrowUpRight size={14} />
          </a>
        </div>
      </footer>
    </div>
  );
}
