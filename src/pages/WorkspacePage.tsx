import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  Check,
  Download,
  FileText,
  Loader2,
  Mail,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import {
  createEmailTemplate,
  createInterview,
  deleteEmailTemplate,
  deleteInterview,
  deleteResumeVersion,
  deleteSavedSearch,
  downloadInterviewsCalendar,
  fetchEmailTemplates,
  fetchInterviews,
  fetchResumeVersions,
  fetchSavedSearches,
  runSavedSearch,
  updateEmailTemplate,
  updateInterview,
} from "../lib/api";
import {
  INTERVIEW_MODES,
  INTERVIEW_STAGES,
  type EmailTemplate,
  type Interview,
  type InterviewMode,
  type InterviewStage,
  type ResumeVersion,
  type SavedSearch,
} from "../shared/workspace";
import "./WorkspacePage.css";
import LogoMark from "../components/LogoMark";

type Tab = "interviews" | "resumes" | "searches" | "templates";

const REMINDER_OFFSETS: Record<string, number> = {
  none: 0,
  "1h": 3_600_000,
  "1d": 86_400_000,
  "2d": 172_800_000,
};

function pretty(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export default function WorkspacePage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("interviews");
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [versions, setVersions] = useState<ResumeVersion[]>([]);
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [iTitle, setITitle] = useState("");
  const [iCompany, setICompany] = useState("");
  const [iStage, setIStage] = useState<InterviewStage>("screen");
  const [iDate, setIDate] = useState("");
  const [iMode, setIMode] = useState<InterviewMode>("video");
  const [iNotes, setINotes] = useState("");
  const [iReminder, setIReminder] = useState("1d");
  const [iEmail, setIEmail] = useState("");

  const [templateId, setTemplateId] = useState("");
  const [tName, setTName] = useState("");
  const [tSubject, setTSubject] = useState("");
  const [tBody, setTBody] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchInterviews(),
      fetchResumeVersions(),
      fetchSavedSearches(),
      fetchEmailTemplates(),
    ])
      .then(([items, resumeVersions, saved, emailTemplates]) => {
        if (!alive) return;
        setInterviews(items);
        setVersions(resumeVersions);
        setSearches(saved);
        setTemplates(emailTemplates);
      })
      .catch((err) => alive && setError((err as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  }

  async function addInterview() {
    if (!iTitle.trim() || !iDate) {
      setError("Add a role and a date/time.");
      return;
    }
    setBusy("interview");
    setError("");
    try {
      const offset = REMINDER_OFFSETS[iReminder] || 0;
      const reminderAt =
        offset && iDate
          ? new Date(new Date(iDate).getTime() - offset).toISOString()
          : undefined;
      const interview = await createInterview({
        jobTitle: iTitle,
        company: iCompany,
        stage: iStage,
        scheduledAt: new Date(iDate).toISOString(),
        mode: iMode,
        notes: iNotes,
        reminderEmail: iEmail,
        reminderAt,
      });
      setInterviews((prev) =>
        [...prev, interview].sort((a, b) =>
          a.scheduledAt.localeCompare(b.scheduledAt),
        ),
      );
      setITitle("");
      setICompany("");
      setIDate("");
      setINotes("");
      setIReminder("1d");
      setIEmail("");
      flash("Interview added.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function toggleInterview(item: Interview) {
    setBusy(item.id);
    try {
      const updated = await updateInterview(item.id, { done: !item.done });
      setInterviews((prev) =>
        prev.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function removeInterview(id: string) {
    if (!window.confirm("Delete this interview?")) return;
    setBusy(id);
    try {
      await deleteInterview(id);
      setInterviews((prev) => prev.filter((entry) => entry.id !== id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function saveCalendar() {
    try {
      await downloadInterviewsCalendar();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function openVersion(version: ResumeVersion) {
    const payload = {
      resume: version.resume,
      meta: { seconds: 0, llm: false, sourceWords: 0, jdKeywords: 0 },
    };
    try {
      localStorage.setItem("portfolio-resume-last", JSON.stringify(payload));
    } catch {
      /* ignore */
    }
    navigate("/studio/resume");
  }

  function downloadVersion(version: ResumeVersion) {
    const text =
      version.resume.plainText || `${version.name}\n\n${version.targetRole}`;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${version.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "resume"}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function removeVersion(id: string) {
    if (!window.confirm("Delete this resume version?")) return;
    setBusy(id);
    try {
      await deleteResumeVersion(id);
      setVersions((prev) => prev.filter((entry) => entry.id !== id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function runSearch(item: SavedSearch) {
    setBusy(item.id);
    setError("");
    try {
      const result = await runSavedSearch(item.id);
      try {
        localStorage.setItem("portfolio-search-result", JSON.stringify(result));
      } catch {
        /* ignore */
      }
      navigate("/studio");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function removeSearch(id: string) {
    if (!window.confirm("Delete this saved search?")) return;
    setBusy(id);
    try {
      await deleteSavedSearch(id);
      setSearches((prev) => prev.filter((entry) => entry.id !== id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function submitTemplate() {
    if (!tName.trim() || !tSubject.trim() || tBody.trim().length < 10) {
      setError("Give the template a name, subject and body.");
      return;
    }
    setBusy("template");
    setError("");
    try {
      if (templateId) {
        const updated = await updateEmailTemplate(templateId, {
          name: tName,
          subject: tSubject,
          body: tBody,
        });
        setTemplates((prev) =>
          prev.map((entry) => (entry.id === updated.id ? updated : entry)),
        );
        flash("Template updated.");
      } else {
        const created = await createEmailTemplate({
          name: tName,
          subject: tSubject,
          body: tBody,
        });
        setTemplates((prev) => [...prev, created]);
        flash("Template saved.");
      }
      setTemplateId("");
      setTName("");
      setTSubject("");
      setTBody("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  function editTemplate(template: EmailTemplate) {
    setTemplateId(template.id);
    setTName(template.name);
    setTSubject(template.subject);
    setTBody(template.body);
    setTab("templates");
  }

  async function removeTemplate(id: string) {
    if (!window.confirm("Delete this template?")) return;
    setBusy(id);
    try {
      await deleteEmailTemplate(id);
      setTemplates((prev) => prev.filter((entry) => entry.id !== id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="workspace-page" data-theme="ember">
      <header className="workspace-nav">
        <div className="workspace-shell workspace-nav-inner">
          <Link to="/studio" className="workspace-brand">
            <LogoMark className="workspace-mark" />
            Portfolio Jobs
          </Link>
          <nav>
            <Link to="/studio">
              <ArrowLeft size={13} /> Job search
            </Link>
            <Link to="/studio/resume">Resume builder</Link>
            <Link to="/studio/analytics">Analytics</Link>
          </nav>
        </div>
      </header>

      <main className="workspace-shell">
        <header className="workspace-head">
          <span className="workspace-eyebrow">Workspace</span>
          <h1>Interviews, resumes, searches &amp; templates</h1>
          <p>
            Keep the whole search in one place. Everything here is private to your
            account.
          </p>
        </header>

        <div className="workspace-tabs">
          {(
            [
              ["interviews", "Interviews", CalendarDays],
              ["resumes", "Resume versions", FileText],
              ["searches", "Saved searches", Search],
              ["templates", "Email templates", Mail],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              className={tab === value ? "is-active" : ""}
              onClick={() => setTab(value)}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>

        {error && (
          <p className="workspace-alert workspace-alert-error">
            <AlertCircle size={14} /> {error}
          </p>
        )}
        {notice && (
          <p className="workspace-alert workspace-alert-ok">
            <Check size={14} /> {notice}
          </p>
        )}

        {loading ? (
          <div className="workspace-loading">
            <Loader2 className="spin" size={18} /> Loading workspace…
          </div>
        ) : (
          <>
            {tab === "interviews" && (
              <div className="workspace-grid">
                <section className="workspace-card">
                  <div className="workspace-card-head">
                    <h2>Add an interview</h2>
                    <button className="btn btn-ghost" onClick={() => void saveCalendar()}>
                      <Download size={14} /> Calendar (.ics)
                    </button>
                  </div>
                  <div className="workspace-form">
                    <label className="field">
                      <span>Role</span>
                      <input
                        value={iTitle}
                        onChange={(event) => setITitle(event.target.value)}
                        placeholder="Backend Engineer"
                      />
                    </label>
                    <label className="field">
                      <span>Company</span>
                      <input
                        value={iCompany}
                        onChange={(event) => setICompany(event.target.value)}
                        placeholder="Acme"
                      />
                    </label>
                    <div className="workspace-row">
                      <label className="field">
                        <span>Stage</span>
                        <select
                          value={iStage}
                          onChange={(event) =>
                            setIStage(event.target.value as InterviewStage)
                          }
                        >
                          {INTERVIEW_STAGES.map((stage) => (
                            <option key={stage} value={stage}>
                              {pretty(stage)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Mode</span>
                        <select
                          value={iMode}
                          onChange={(event) =>
                            setIMode(event.target.value as InterviewMode)
                          }
                        >
                          {INTERVIEW_MODES.map((mode) => (
                            <option key={mode} value={mode}>
                              {pretty(mode)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="workspace-row">
                      <label className="field">
                        <span>Date &amp; time</span>
                        <input
                          type="datetime-local"
                          value={iDate}
                          onChange={(event) => setIDate(event.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>Reminder</span>
                        <select
                          value={iReminder}
                          onChange={(event) => setIReminder(event.target.value)}
                        >
                          <option value="none">No reminder</option>
                          <option value="1h">1 hour before</option>
                          <option value="1d">1 day before</option>
                          <option value="2d">2 days before</option>
                        </select>
                      </label>
                    </div>
                    <label className="field">
                      <span>Reminder email · optional</span>
                      <input
                        type="email"
                        value={iEmail}
                        onChange={(event) => setIEmail(event.target.value)}
                        placeholder="you@gmail.com"
                      />
                    </label>
                    <label className="field">
                      <span>Notes</span>
                      <textarea
                        value={iNotes}
                        onChange={(event) => setINotes(event.target.value)}
                        rows={3}
                        placeholder="Panel names, topics, questions to prepare…"
                      />
                    </label>
                    <button
                      className="btn btn-accent"
                      onClick={() => void addInterview()}
                      disabled={busy === "interview"}
                    >
                      {busy === "interview" ? (
                        <Loader2 className="spin" size={14} />
                      ) : (
                        <Plus size={14} />
                      )}
                      Add interview
                    </button>
                  </div>
                </section>

                <section className="workspace-card">
                  <div className="workspace-card-head">
                    <h2>Your interviews</h2>
                    <span>{interviews.length}</span>
                  </div>
                  {interviews.length === 0 ? (
                    <p className="workspace-empty">
                      No interviews yet. Add the first one when you get a call.
                    </p>
                  ) : (
                    <div className="workspace-list">
                      {interviews.map((item) => (
                        <article
                          className={`workspace-item ${item.done ? "is-done" : ""}`}
                          key={item.id}
                        >
                          <div>
                            <strong>
                              {item.jobTitle}
                              {item.company ? ` · ${item.company}` : ""}
                            </strong>
                            <span>
                              {new Date(item.scheduledAt).toLocaleString()} ·{" "}
                              {pretty(item.stage)} · {item.mode}
                            </span>
                            {item.reminderAt && (
                              <span>
                                Reminder {new Date(item.reminderAt).toLocaleString()}
                                {item.reminderSentAt ? " · sent" : ""}
                              </span>
                            )}
                            {item.notes && <p>{item.notes}</p>}
                          </div>
                          <div className="workspace-item-actions">
                            <button
                              type="button"
                              onClick={() => void toggleInterview(item)}
                              disabled={busy === item.id}
                            >
                              {item.done ? "Reopen" : "Done"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeInterview(item.id)}
                              aria-label="Delete interview"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {tab === "resumes" && (
              <section className="workspace-card">
                <div className="workspace-card-head">
                  <h2>Resume versions</h2>
                  <span>{versions.length}</span>
                </div>
                {versions.length === 0 ? (
                  <p className="workspace-empty">
                    No saved versions. Build a resume and use{" "}
                    <b>Save version</b> in the builder.
                  </p>
                ) : (
                  <div className="workspace-list">
                    {versions.map((version) => (
                      <article className="workspace-item" key={version.id}>
                        <div>
                          <strong>{version.name}</strong>
                          <span>
                            {[version.targetRole, version.company]
                              .filter(Boolean)
                              .join(" · ") || "Tailored resume"}
                          </span>
                          <span>
                            Saved {new Date(version.updatedAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="workspace-item-actions">
                          <button type="button" onClick={() => openVersion(version)}>
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadVersion(version)}
                          >
                            <Download size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeVersion(version.id)}
                            aria-label="Delete version"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tab === "searches" && (
              <section className="workspace-card">
                <div className="workspace-card-head">
                  <h2>Saved searches</h2>
                  <span>{searches.length}</span>
                </div>
                {searches.length === 0 ? (
                  <p className="workspace-empty">
                    No saved searches. Run a search in Job search and click{" "}
                    <b>Save search</b>.
                  </p>
                ) : (
                  <div className="workspace-list">
                    {searches.map((item) => (
                      <article className="workspace-item" key={item.id}>
                        <div>
                          <strong>{item.name}</strong>
                          <span>
                            {item.preferences.roles || "Any role"} ·{" "}
                            {item.preferences.location || "Any location"} ·{" "}
                            {item.preferences.seniority}
                          </span>
                          <span>
                            Last run{" "}
                            {item.lastRunAt
                              ? new Date(item.lastRunAt).toLocaleString()
                              : "never"}
                          </span>
                        </div>
                        <div className="workspace-item-actions">
                          <button
                            type="button"
                            onClick={() => void runSearch(item)}
                            disabled={busy === item.id}
                          >
                            {busy === item.id ? (
                              <Loader2 className="spin" size={12} />
                            ) : (
                              <Play size={12} />
                            )}
                            Run
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeSearch(item.id)}
                            aria-label="Delete saved search"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {tab === "templates" && (
              <div className="workspace-grid">
                <section className="workspace-card">
                  <div className="workspace-card-head">
                    <h2>{templateId ? "Edit template" : "New template"}</h2>
                    {templateId && (
                      <button
                        className="btn btn-ghost"
                        onClick={() => {
                          setTemplateId("");
                          setTName("");
                          setTSubject("");
                          setTBody("");
                        }}
                      >
                        New
                      </button>
                    )}
                  </div>
                  <div className="workspace-form">
                    <label className="field">
                      <span>Name</span>
                      <input
                        value={tName}
                        onChange={(event) => setTName(event.target.value)}
                        placeholder="Recruiter intro"
                      />
                    </label>
                    <label className="field">
                      <span>Subject</span>
                      <input
                        value={tSubject}
                        onChange={(event) => setTSubject(event.target.value)}
                        placeholder="Application: {{role}}"
                      />
                    </label>
                    <label className="field">
                      <span>Body</span>
                      <textarea
                        value={tBody}
                        onChange={(event) => setTBody(event.target.value)}
                        rows={7}
                        placeholder="Hi {{name}}, …"
                      />
                    </label>
                    <button
                      className="btn btn-accent"
                      onClick={() => void submitTemplate()}
                      disabled={busy === "template"}
                    >
                      {busy === "template" ? (
                        <Loader2 className="spin" size={14} />
                      ) : (
                        <Plus size={14} />
                      )}
                      {templateId ? "Update template" : "Save template"}
                    </button>
                  </div>
                </section>

                <section className="workspace-card">
                  <div className="workspace-card-head">
                    <h2>Your templates</h2>
                    <span>{templates.length}</span>
                  </div>
                  {templates.length === 0 ? (
                    <p className="workspace-empty">
                      No templates yet. Save one to reuse in outreach.
                    </p>
                  ) : (
                    <div className="workspace-list">
                      {templates.map((template) => (
                        <article className="workspace-item" key={template.id}>
                          <div>
                            <strong>{template.name}</strong>
                            <span>{template.subject}</span>
                            <p>{template.body.slice(0, 140)}</p>
                          </div>
                          <div className="workspace-item-actions">
                            <button
                              type="button"
                              onClick={() => editTemplate(template)}
                              aria-label="Edit template"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeTemplate(template.id)}
                              aria-label="Delete template"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
