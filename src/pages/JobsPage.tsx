import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  CalendarClock,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TriangleAlert,
  UploadCloud,
  X,
} from "lucide-react";
import type {
  ApplicationOutreach,
  ApplicationStatus,
  Job,
  JobAlert,
  JobApplication,
  JobPreferences,
  JobSearchResult,
  JobSourceStatus,
  MatchedJob,
  ResumeRoleScan,
} from "../shared/jobs";
import type { EmailTemplate } from "../shared/workspace";
import { APPLICATION_STATUSES } from "../shared/jobs";
import {
  addSkill,
  createEmailTemplate,
  createJobAlert,
  deleteJobAlert,
  downloadJobAlertSheet,
  fetchApplications,
  fetchEmailTemplates,
  fetchJobAlerts,
  fetchLazeeStatus,
  fetchSkills,
  markOutreachReplied,
  removeSkill,
  prepareApplication,
  runJobAlert,
  saveSavedSearch,
  scanResume,
  searchJobs,
  sendOutreach,
  updateApplication,
  updateJobAlert,
} from "../lib/api";
import "./StudioPage.css";
import "./StudioPro.css";
import "./JobsPage.css";
import StudioHeader from "../components/StudioHeader";

type Stage = "idle" | "working" | "ready";

const STEPS = [
  { at: 0, title: "Reading the resume", detail: "Finding the specialisation and evidence" },
  { at: 24, title: "Scanning live roles", detail: "Public job boards, queried in parallel" },
  { at: 56, title: "Ranking the matches", detail: "Skills, title, location and recency" },
  { at: 82, title: "Preparing the shortlist", detail: "The roles worth your attention" },
];

const SOURCE_LINKS: Record<string, string> = {
  remotive: "https://remotive.com",
  arbeitnow: "https://www.arbeitnow.com",
  himalayas: "https://himalayas.app",
  remoteok: "https://remoteok.com",
  jobicy: "https://jobicy.com",
  weworkremotely: "https://weworkremotely.com",
  workingnomads: "https://www.workingnomads.com",
  theirstack: "https://theirstack.com",
  hirebase: "https://www.hirebase.org",
  jsearch: "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch",
  serpapi: "https://serpapi.com",
  naukri: "https://www.naukri.com",
  linkedin: "https://www.linkedin.com/jobs/",
  "linkedin-browser": "https://www.linkedin.com/jobs/",
  jobspy: "https://github.com/Bunsly/JobSpy",
  lazee: "https://lazee.dev/careers",
  careerjet: "https://www.careerjet.co.in",
  indeed: "https://www.indeed.com",
};

const DEFAULT_PREFS: JobPreferences = {
  roles: "",
  location: "",
  remoteOnly: false,
  includeWorldwide: true,
  seniority: "auto",
  keywords: "",
  internshipsOnly: false,
  includeUnknownExperience: true,
};

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function relative(iso: string | null): string {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function hourLabel(hour: number): string {
  const value = hour % 24;
  const suffix = value >= 12 ? "pm" : "am";
  return `${value % 12 || 12}${suffix}`;
}

function alertWindowLabel(alert: JobAlert): string {
  const timezone = alert.timezone === "Asia/Kolkata" ? "IST" : alert.timezone;
  return `${hourLabel(alert.sendWindowStart ?? 18)}–${hourLabel(
    alert.sendWindowEnd ?? 21,
  )} ${timezone}`;
}

function matchLabel(match: number): string {
  if (match >= 85) return "Excellent match";
  if (match >= 70) return "Strong match";
  if (match >= 55) return "Good match";
  return "Worth a look";
}

function StatusPill({ status }: { status: ApplicationStatus }) {
  return <span className={`app-status app-status-${status}`}>{status}</span>;
}

function JobCard({
  job,
  application,
  onOpen,
  onPrepare,
  onAddSkill,
  addingSkill,
}: {
  job: MatchedJob;
  application?: JobApplication;
  onOpen: () => void;
  onPrepare: () => void;
  onAddSkill: (skill: string) => void;
  addingSkill: string;
}) {
  return (
    <article className="job-card">
      <div className="job-card-top">
        <span className={`job-match ${job.match >= 80 ? "is-high" : job.match >= 65 ? "is-mid" : ""}`}>
          <strong>{job.match}</strong>
          <span>match</span>
        </span>
        <div className="job-source">
          <span>{job.sourceLabel}</span>
          {job.postedAt && <span>{relative(job.postedAt)}</span>}
        </div>
      </div>

      <h3>{job.title}</h3>
      <div className="job-company">
        <Building2 size={13} />
        {job.company || "Company not listed"}
      </div>

      <div className="job-meta">
        <span>
          <MapPin size={12} /> {job.location || "Location not specified"}
        </span>
        {job.experience && (
          <span>
            <Briefcase size={12} /> {job.experience}
          </span>
        )}
        {job.salary && (
          <span>
            <Briefcase size={12} /> {job.salary}
          </span>
        )}
        {job.postedAt && (
          <span>
            <Clock size={12} /> {relative(job.postedAt)}
          </span>
        )}
      </div>

      {job.reasons.length > 0 && (
        <ul className="job-reasons">
          {job.reasons.slice(0, 3).map((reason) => (
            <li key={reason}>
              <Check size={12} /> {reason}
            </li>
          ))}
        </ul>
      )}

      {job.matchedSkills.length > 0 && (
        <div className="job-tags">
          {job.matchedSkills.slice(0, 5).map((skill) => (
            <span key={skill}>{skill}</span>
          ))}
        </div>
      )}

      {job.missing.length > 0 && (
        <div className="job-missing">
          <span>Not in your resume — add only if you truly have it:</span>
          <div className="job-missing-tags">
            {job.missing.map((skill) => (
              <button
                key={skill}
                type="button"
                className="skill-gap"
                onClick={() => onAddSkill(skill)}
                disabled={Boolean(addingSkill)}
                title="Add to matching skills (never written into your resume or cover letter)"
              >
                {skill} <Plus size={10} />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="job-actions">
        <a className="btn btn-ghost" href={job.url} target="_blank" rel="noreferrer noopener">
          View role <ExternalLink size={13} />
        </a>
        {application ? (
          <button className="btn btn-accent" onClick={onOpen}>
            View kit <ArrowUpRight size={13} />
          </button>
        ) : (
          <button className="btn btn-accent" onClick={onPrepare}>
            Prepare application <ArrowUpRight size={13} />
          </button>
        )}
      </div>
      {application && (
        <div className="job-applied">
          <StatusPill status={application.status} />
          <span>Application kit ready</span>
        </div>
      )}
    </article>
  );
}

export default function JobsPage() {
  const [stage, setStage] = useState<Stage>("idle");
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState("");
  const [prefs, setPrefs] = useState<JobPreferences>(DEFAULT_PREFS);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState<JobSearchResult | null>(null);
  const [liveSources, setLiveSources] = useState<JobSourceStatus[]>([]);
  const [lastSearchAt, setLastSearchAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem("portfolio-last-search");
    } catch {
      return null;
    }
  });
  const [roleScan, setRoleScan] = useState<ResumeRoleScan | null>(null);
  const [roleScanState, setRoleScanState] = useState<
    "idle" | "scanning" | "ready" | "error"
  >("idle");
  const [lazeeConnected, setLazeeConnected] = useState(false);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [alerts, setAlerts] = useState<JobAlert[]>([]);
  const [alertEmail, setAlertEmail] = useState("");
  const [alertHours, setAlertHours] = useState(24);
  const [alertMin, setAlertMin] = useState(65);
  const [alertLimit, setAlertLimit] = useState(25);
  const [alertBusy, setAlertBusy] = useState("");
  const [alertNotice, setAlertNotice] = useState("");
  const [alertError, setAlertError] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [minMatch, setMinMatch] = useState(0);
  const [sort, setSort] = useState<"match" | "newest">("match");
  const [includeSeen, setIncludeSeen] = useState(false);
  const [extraSkills, setExtraSkills] = useState<string[]>([]);
  const [skillBusy, setSkillBusy] = useState("");
  const [skillNotice, setSkillNotice] = useState("");
  const [searchNotice, setSearchNotice] = useState("");
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [activeMatch, setActiveMatch] = useState(0);
  const [activeApp, setActiveApp] = useState<JobApplication | null>(null);
  const [kitLoading, setKitLoading] = useState(false);
  const [coverDraft, setCoverDraft] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [outreachTo, setOutreachTo] = useState("");
  const [outreachSubject, setOutreachSubject] = useState("");
  const [outreachBody, setOutreachBody] = useState("");
  const [outreachBusy, setOutreachBusy] = useState(false);
  const [outreachNotice, setOutreachNotice] = useState("");
  const [appFilter, setAppFilter] = useState<"all" | ApplicationStatus>("all");
  const [searchParams] = useSearchParams();
  const internshipIntent = searchParams.get("internships") === "1";
  const intervalRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const roleScanSeq = useRef(0);

  const scanForRoles = useCallback(async (input: { file?: File; resumeText?: string }) => {
    const seq = ++roleScanSeq.current;
    setRoleScanState("scanning");
    try {
      const scan = await scanResume(input);
      if (seq !== roleScanSeq.current) return;
      setRoleScan(scan);
      setRoleScanState("ready");
    } catch {
      if (seq !== roleScanSeq.current) return;
      setRoleScan(null);
      setRoleScanState("error");
    }
  }, []);

  useEffect(() => {
    fetchApplications().then(setApplications).catch(() => {});
    fetchJobAlerts().then(setAlerts).catch(() => {});
    fetchSkills().then(setExtraSkills).catch(() => {});
    fetchEmailTemplates().then(setTemplates).catch(() => {});
    fetchLazeeStatus()
      .then((status) => setLazeeConnected(status.connected))
      .catch(() => {});
    try {
      const raw = localStorage.getItem("portfolio-search-result");
      if (raw) {
        const saved = JSON.parse(raw) as JobSearchResult;
        localStorage.removeItem("portfolio-search-result");
        if (saved?.jobs) {
          setResult(saved);
          setPrefs(saved.preferences);
          setAlertEmail(saved.profile.email || "");
          setStage("ready");
          window.setTimeout(() => {
            resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 60);
        }
      }
    } catch {
      /* ignore malformed pending result */
    }
  }, []);

  useEffect(() => {
    if (!internshipIntent) return;
    setPrefs((current) => ({
      ...current,
      internshipsOnly: true,
      seniority: "junior",
    }));
  }, [internshipIntent]);

  useEffect(() => {
    if (mode !== "paste") return;
    const text = pasted.trim();
    if (text.length < 200) {
      roleScanSeq.current += 1;
      setRoleScan(null);
      setRoleScanState("idle");
      return;
    }
    const timer = window.setTimeout(() => {
      void scanForRoles({ resumeText: text });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [mode, pasted, scanForRoles]);

  useEffect(() => {
    if (mode !== "upload" || file) return;
    roleScanSeq.current += 1;
    setRoleScan(null);
    setRoleScanState("idle");
  }, [mode, file]);

  useEffect(() => {
    if (stage !== "working") return;
    setProgress(3);
    setStepIndex(0);
    intervalRef.current = window.setInterval(() => {
      setProgress((p) => {
        const next = Math.min(92, p + Math.random() * 5 + 2);
        setStepIndex(STEPS.reduce((acc, s, i) => (next >= s.at ? i : acc), 0));
        return next;
      });
    }, 750);
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, [stage]);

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
    void scanForRoles({ file: f });
  }

  const suggestedRoleChoices = useMemo(() => {
    if (!roleScan) return [];
    const existing = new Set(
      prefs.roles
        .split(/[,;/]/)
        .map((role) => role.trim().toLowerCase())
        .filter(Boolean),
    );
    return roleScan.roles
      .filter((role) => !existing.has(role.toLowerCase()))
      .slice(0, 8);
  }, [roleScan, prefs.roles]);

  function addSuggestedRole(role: string) {
    setPrefs((current) => {
      const existing = current.roles
        .split(/[,;/]/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (existing.some((entry) => entry.toLowerCase() === role.toLowerCase())) {
        return current;
      }
      return { ...current, roles: [...existing, role].join(", ") };
    });
  }

  function addAllSuggestedRoles() {
    setPrefs((current) => {
      const existing = current.roles
        .split(/[,;/]/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      const keys = new Set(existing.map((entry) => entry.toLowerCase()));
      for (const role of suggestedRoleChoices) {
        if (!keys.has(role.toLowerCase())) {
          existing.push(role);
          keys.add(role.toLowerCase());
        }
      }
      return { ...current, roles: existing.join(", ") };
    });
  }

  async function run() {
    setError("");
    setWarning("");
    if (mode === "upload" && !file) {
      setError("Add your resume first.");
      return;
    }
    if (mode === "paste" && pasted.trim().length < 200) {
      setError("Paste at least a few lines of resume text.");
      return;
    }
    const targetRoles = prefs.roles
      .split(/[,;/]/)
      .map((role) => role.trim())
      .filter(Boolean);
    if (!targetRoles.length) {
      setError("Add at least one target role. Separate multiple roles with commas.");
      return;
    }
    setStage("working");
    setLiveSources([]);
    try {
      const res = await searchJobs({
        file: mode === "upload" ? file || undefined : undefined,
        resumeText: mode === "paste" ? pasted : undefined,
        preferences: prefs,
        includeSeen,
        onSource: (source) =>
          setLiveSources((current) => [
            ...current.filter((entry) => entry.source !== source.source),
            source,
          ]),
      });
      setResult(res);
      setLastSearchAt(res.createdAt);
      try {
        localStorage.setItem("portfolio-last-search", res.createdAt);
      } catch {
        /* ignore private-mode storage failures */
      }
      setAlertEmail(res.profile.email || "");
      setProgress(100);
      setStepIndex(STEPS.length - 1);
      setApplications(await fetchApplications().catch(() => []));
      await new Promise((r) => setTimeout(r, 350));
      setStage("ready");
      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 250);
    } catch (err) {
      setError((err as Error).message);
      setStage("idle");
      setProgress(0);
    }
  }

  async function saveCurrentSearch() {
    if (!result) return;
    const name = window.prompt(
      "Name this search",
      `${prefs.roles || "Search"}${prefs.location ? ` · ${prefs.location}` : ""}`,
    );
    if (!name) return;
    try {
      const saved = await saveSavedSearch({
        name,
        file: mode === "upload" ? file || undefined : undefined,
        resumeText: mode === "paste" ? pasted : undefined,
        preferences: prefs,
      });
      setSearchNotice(`Saved “${saved.name}” — open Workspace to rerun it.`);
      window.setTimeout(() => setSearchNotice(""), 6000);
    } catch (err) {
      setSearchNotice((err as Error).message);
    }
  }

  function applyTemplate(id: string) {
    const template = templates.find((entry) => entry.id === id);
    if (!template) return;
    const fill = (value: string) =>
      value
        .replaceAll("{{role}}", activeJob?.title || "")
        .replaceAll("{{company}}", activeJob?.company || "")
        .replaceAll("{{name}}", "");
    setOutreachSubject(fill(template.subject));
    setOutreachBody(fill(template.body));
    setOutreachNotice(`Loaded template “${template.name}”.`);
  }

  async function saveOutreachTemplate() {
    if (!activeJob) return;
    const name = window.prompt("Name this template", `${activeJob.title} outreach`);
    if (!name) return;
    try {
      const template = await createEmailTemplate({
        name,
        subject: outreachSubject,
        body: outreachBody,
      });
      setTemplates((prev) =>
        [...prev, template].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setOutreachNotice(`Template “${template.name}” saved.`);
    } catch (err) {
      setOutreachNotice((err as Error).message);
    }
  }

  function resetSearch() {
    setStage("idle");
    setResult(null);
    setError("");
    setWarning("");
    setQuery("");
    setSource("all");
    setMinMatch(0);
    setFile(null);
    setPasted("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function openKit(job: Job, match: number) {
    setActiveJob(job);
    setActiveMatch(match);
    setActiveApp(null);
    setCoverDraft("");
    setKitLoading(true);
    setError("");
    setSavedNotice("");
    const existing = applications.find((app) => app.job.url === job.url);
    if (existing) {
      setActiveApp(existing);
      setCoverDraft(existing.coverLetter);
      primeOutreach(existing);
      setKitLoading(false);
      return;
    }
    try {
      if (!result) throw new Error("Run the search again before preparing an application.");
      const app = await prepareApplication(result.runId, job.id);
      setActiveApp(app);
      setCoverDraft(app.coverLetter);
      primeOutreach(app);
      setApplications((prev) => [app, ...prev.filter((x) => x.id !== app.id)]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setKitLoading(false);
    }
  }

  async function addMissingSkill(skill: string) {
    if (skillBusy) return;
    setSkillBusy(skill);
    setSkillNotice("");
    try {
      const updated = await addSkill(skill);
      setExtraSkills(updated);
      setSkillNotice(
        `${skill} added — used for matching only, never written into your resume.`,
      );
      setResult((prev) =>
        prev
          ? {
              ...prev,
              jobs: prev.jobs.map((job) => ({
                ...job,
                missing: job.missing.filter(
                  (item) => item.toLowerCase() !== skill.toLowerCase(),
                ),
              })),
            }
          : prev,
      );
    } catch (err) {
      setSkillNotice((err as Error).message);
    } finally {
      setSkillBusy("");
      setTimeout(() => setSkillNotice(""), 5000);
    }
  }

  async function removeBankSkill(skill: string) {
    if (skillBusy) return;
    setSkillBusy(skill);
    setSkillNotice("");
    try {
      const updated = await removeSkill(skill);
      setExtraSkills(updated);
      setSkillNotice(`${skill} removed.`);
    } catch (err) {
      setSkillNotice((err as Error).message);
    } finally {
      setSkillBusy("");
      setTimeout(() => setSkillNotice(""), 5000);
    }
  }

  function primeOutreach(app: JobApplication) {
    setOutreachTo("");
    setOutreachSubject(`Application: ${app.job.title} at ${app.job.company}`);
    setOutreachBody(app.coverLetter || "");
    setOutreachNotice("");
  }

  function openSaved(app: JobApplication) {
    setActiveJob(app.job);
    setActiveMatch(app.match);
    setActiveApp(app);
    setCoverDraft(app.coverLetter);
    primeOutreach(app);
    setKitLoading(false);
    setSavedNotice("");
    setError("");
  }

  async function markOutreachReply(item: ApplicationOutreach) {
    if (!activeApp) return;
    setOutreachBusy(true);
    setOutreachNotice("");
    try {
      const updated = await markOutreachReplied(activeApp.id, item.id);
      setActiveApp(updated);
      setApplications((prev) => prev.map((app) => (app.id === updated.id ? updated : app)));
      setOutreachNotice("Marked as replied.");
    } catch (err) {
      setOutreachNotice((err as Error).message);
    } finally {
      setOutreachBusy(false);
    }
  }

  async function sendOutreachEmail() {
    if (!activeApp) return;
    setOutreachBusy(true);
    setOutreachNotice("");
    try {
      const data = await sendOutreach(activeApp.id, {
        to: outreachTo,
        subject: outreachSubject,
        body: outreachBody,
      });
      setActiveApp(data.application);
      setApplications((prev) =>
        prev.map((app) => (app.id === data.application.id ? data.application : app)),
      );
      setOutreachNotice(
        data.outreach.status === "sent"
          ? `Email sent to ${data.outreach.to}.`
          : `Send failed: ${data.outreach.error || "unknown error"}`,
      );
    } catch (err) {
      setOutreachNotice((err as Error).message);
    } finally {
      setOutreachBusy(false);
    }
  }

  async function saveKit(status?: ApplicationStatus, letter?: string) {
    if (!activeApp) return;
    setSavedNotice("");
    try {
      const updated = await updateApplication(activeApp.id, {
        status,
        coverLetter: letter ?? coverDraft,
      });
      setActiveApp(updated);
      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setSavedNotice("Saved");
      setTimeout(() => setSavedNotice(""), 1800);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function copyCover() {
    try {
      await navigator.clipboard.writeText(coverDraft);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  }

  async function changeStatus(app: JobApplication, status: ApplicationStatus) {
    try {
      const updated = await updateApplication(app.id, { status });
      setApplications((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      if (activeApp?.id === updated.id) setActiveApp(updated);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function createAlert() {
    if (!result) return;
    setAlertError("");
    setAlertNotice("");
    setAlertBusy("create");
    try {
      const alert = await createJobAlert({
        runId: result.runId,
        email: alertEmail || result.profile.email || "",
        intervalHours: alertHours,
        minMatch: alertMin,
        limit: alertLimit,
      });
      setAlerts((prev) => [alert, ...prev.filter((item) => item.id !== alert.id)]);
      setAlertNotice(
        `Alert created. The first sheet goes to ${alert.email} on the next run — or send it now.`,
      );
    } catch (err) {
      setAlertError((err as Error).message);
    } finally {
      setAlertBusy("");
    }
  }

  async function runAlertNow(alert: JobAlert) {
    setAlertError("");
    setAlertNotice("");
    setAlertBusy(alert.id);
    try {
      const resultRun = await runJobAlert(alert.id);
      setAlerts((prev) => prev.map((item) => (item.id === alert.id ? resultRun.alert : item)));
      setAlertNotice(resultRun.message);
    } catch (err) {
      setAlertError((err as Error).message);
    } finally {
      setAlertBusy("");
    }
  }

  async function toggleAlert(alert: JobAlert) {
    setAlertError("");
    try {
      const updated = await updateJobAlert(alert.id, { active: !alert.active });
      setAlerts((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setAlertError((err as Error).message);
    }
  }

  async function removeAlert(alert: JobAlert) {
    setAlertError("");
    try {
      await deleteJobAlert(alert.id);
      setAlerts((prev) => prev.filter((item) => item.id !== alert.id));
      setAlertNotice("Alert deleted.");
    } catch (err) {
      setAlertError((err as Error).message);
    }
  }

  async function downloadSheet(alert: JobAlert) {
    setAlertError("");
    try {
      await downloadJobAlertSheet(
        alert.id,
        `${alert.candidateName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-job-matches.xlsx`,
      );
    } catch (err) {
      setAlertError((err as Error).message);
    }
  }

  const filtered = useMemo(() => {
    if (!result) return [];
    let list = [...result.jobs];
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((j) =>
        `${j.title} ${j.company} ${j.tags.join(" ")} ${j.description}`.toLowerCase().includes(q),
      );
    }
    if (source !== "all") list = list.filter((j) => j.source === source);
    if (minMatch) list = list.filter((j) => j.match >= minMatch);
    list.sort((a, b) =>
      sort === "match"
        ? b.match - a.match
        : (b.postedAt || "").localeCompare(a.postedAt || ""),
    );
    return list;
  }, [result, query, source, minMatch, sort]);

  const failedSources = useMemo(
    () => (result?.sources || []).filter((s) => !s.ok),
    [result],
  );
  const sources = useMemo(
    () => (result?.sources || []).filter((s) => s.ok),
    [result],
  );
  const strong = result ? result.jobs.filter((j) => j.match >= 70).length : 0;
  const allNaukri =
    Boolean(result?.jobs.length) && result!.jobs.every((job) => job.source === "naukri");
  const directQuery =
    prefs.roles
      .split(/[,;/]/)
      .map((role) => role.trim())
      .filter(Boolean)[0] ||
    result?.profile.roles[0] ||
    result?.profile.focusLabel ||
    "Professional";
  const directLocation = prefs.location || result?.profile.location || "India";
  const directCity = directLocation.split(",")[0]?.trim() || "India";
  const portalLinks = [
    {
      label: "Careerjet",
      url: `https://www.careerjet.co.in/search/jobs?s=${encodeURIComponent(directQuery)}&l=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Glassdoor",
      url: `https://www.glassdoor.co.in/Job/jobs.htm?sc.keyword=${encodeURIComponent(directQuery)}&locKeyword=${encodeURIComponent(directCity)}`,
    },
    {
      label: "ZipRecruiter",
      url: `https://www.ziprecruiter.com/jobs-search?search=${encodeURIComponent(directQuery)}&location=${encodeURIComponent(directLocation)}`,
    },
    {
      label: "Dice",
      url: `https://www.dice.com/jobs?q=${encodeURIComponent(directQuery)}&location=${encodeURIComponent(directLocation)}`,
    },
    {
      label: "Foundit",
      url: `https://www.foundit.in/srp/results?query=${encodeURIComponent(directQuery)}&locations=${encodeURIComponent(directCity)}`,
    },
    {
      label: "TimesJobs",
      url: `https://www.timesjobs.com/candidate/job-search.html?searchType=personalizedSearch&from=submit&txtKeywords=${encodeURIComponent(directQuery)}&txtLocation=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Shine",
      url: `https://www.shine.com/job-search/${slug(directQuery)}-jobs-in-${slug(directCity)}`,
    },
    {
      label: "Hirist",
      url: `https://www.hirist.tech/search?q=${encodeURIComponent(directQuery)}&l=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Instahyre",
      url: `https://www.instahyre.com/search-jobs/?skill=${encodeURIComponent(directQuery)}&location=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Cutshort",
      url: `https://cutshort.io/jobs?search=${encodeURIComponent(directQuery)}&location=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Wellfound",
      url: `https://wellfound.com/jobs?q=${encodeURIComponent(directQuery)}&l=${encodeURIComponent(directCity)}`,
    },
    {
      label: "Internshala",
      url: `https://internshala.com/internships/${slug(directQuery)}-internship`,
    },
    {
      label: "Unstop",
      url: `https://unstop.com/jobs?search=${encodeURIComponent(directQuery)}`,
    },
    {
      label: "Freshersworld",
      url: `https://www.freshersworld.com/jobs/jobsearch/${slug(directQuery)}-jobs-in-${slug(directCity)}`,
    },
    {
      label: "Naukri Campus",
      url: `https://www.naukri.com/campus/jobs?keyword=${encodeURIComponent(directQuery)}`,
    },
  ];
  const appFor = (job: Job) => applications.find((a) => a.job.url === job.url);
  const filteredApps = useMemo(
    () =>
      appFilter === "all"
        ? applications
        : applications.filter((a) => a.status === appFilter),
    [applications, appFilter],
  );

  return (
    <div className="studio-root studio-v2 studio-v3 jobs-lab" data-theme="ember">
      <div className="grain" aria-hidden="true" />

      <StudioHeader page="jobs" />

      <main>
        <section className="jobs-workspace-hero">
          <div className="shell jobs-workspace">
            <header className="jobs-workspace-head">
              <div>
                <span className="eyebrow">Job search</span>
                <h1>Find your next role.</h1>
                <p>
                  Upload a resume, set the filters, and get a ranked shortlist from
                  live job boards. Every application kit is written from your real experience.
                </p>
              </div>
              <div className="jobs-workspace-links">
                {lastSearchAt && (
                  <span className="jobs-last-search">
                    Last search{" "}
                    {new Date(lastSearchAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                )}
                <Link to="/studio/resume" className="jobs-text-link">
                  Tailor resume
                </Link>
              </div>
            </header>

              <div className="studio-card jobs-card">
                <div className="studio-card-top">
                  <span>Job search</span>
                  <span>Private</span>
                </div>
                <div className="studio-card-head">
                  <div>
                    <span className="mono">One resume / live roles</span>
                    <h2>
                      {stage === "idle" && "Find matches"}
                      {stage === "working" && "Scanning"}
                      {stage === "ready" && "Shortlist ready"}
                    </h2>
                  </div>
                  <span className={`studio-status ${stage}`}>
                    {stage === "idle" ? "Start" : stage === "working" ? "Working" : "Ready"}
                  </span>
                </div>

                {stage === "idle" && (
                  <>
                    <div className="studio-tabs">
                      <button
                        className={mode === "upload" ? "is-active" : ""}
                        onClick={() => setMode("upload")}
                        type="button"
                      >
                        <UploadCloud size={14} /> Upload resume
                      </button>
                      <button
                        className={mode === "paste" ? "is-active" : ""}
                        onClick={() => setMode("paste")}
                        type="button"
                      >
                        <FileText size={14} /> Paste text
                      </button>
                    </div>

                    {mode === "upload" ? (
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
                              <FileText size={21} />
                            </span>
                            <strong>{file.name}</strong>
                            <span>
                              {file.size < 1024
                                ? "<1 KB"
                                : `${(file.size / 1024).toFixed(file.size < 10_240 ? 1 : 0)} KB`}{" "}
                              · ready
                            </span>
                            <em>click to replace</em>
                          </>
                        ) : (
                          <>
                            <span className="drop-icon">
                              <UploadCloud size={21} />
                            </span>
                            <strong>Drop the resume.</strong>
                            <span>PDF, DOCX, TXT · 8 MB max</span>
                            <em>or choose from your desk</em>
                          </>
                        )}
                      </label>
                    ) : (
                      <textarea
                        className="resume-paste"
                        value={pasted}
                        onChange={(e) => setPasted(e.target.value)}
                        placeholder="Paste your resume text here…"
                        rows={6}
                      />
                    )}

                    <div className="job-prefs">
                      <label className="field">
                        <span>Target roles (required)</span>
                        <input
                          value={prefs.roles}
                          onChange={(e) => setPrefs({ ...prefs, roles: e.target.value })}
                          placeholder="e.g. Supply Chain Manager, Procurement Analyst"
                          aria-required="true"
                        />
                        <small className="job-field-hint">
                          Separate multiple roles with commas. The first role is used for the
                          direct portal links.
                        </small>
                      </label>
                      {(roleScanState === "scanning" ||
                        roleScanState === "error" ||
                        suggestedRoleChoices.length > 0 ||
                        (roleScanState === "ready" &&
                          roleScan !== null &&
                          roleScan.roles.length === 0)) && (
                        <div className="role-suggestions" aria-live="polite">
                          <div className="role-suggestions-head">
                            <span>Suggested from your resume</span>
                            {roleScanState === "scanning" && (
                              <Loader2 size={12} className="spin" />
                            )}
                            {roleScanState === "ready" &&
                              suggestedRoleChoices.length > 1 && (
                                <button
                                  type="button"
                                  className="role-suggestion-all"
                                  onClick={addAllSuggestedRoles}
                                >
                                  Use all
                                </button>
                              )}
                          </div>
                          {roleScanState === "scanning" ? (
                            <small>Reading your experience…</small>
                          ) : roleScanState === "error" ? (
                            <small>Could not suggest roles. Enter them manually.</small>
                          ) : roleScanState === "ready" &&
                            roleScan !== null &&
                            roleScan.roles.length === 0 ? (
                            <small>
                              No clear role titles found. Type the roles you want.
                            </small>
                          ) : (
                            <div className="role-suggestion-list">
                              {suggestedRoleChoices.map((role) => (
                                <button
                                  type="button"
                                  className="skill-chip"
                                  key={role}
                                  onClick={() => addSuggestedRole(role)}
                                >
                                  <Plus size={10} />
                                  {role}
                                </button>
                              ))}
                            </div>
                          )}
                          <small className="job-field-hint">
                            Click a role to add it. Nothing changes unless you choose it.
                          </small>
                        </div>
                      )}
                      <div className="field-row">
                        <label className="field">
                          <span>Location</span>
                          <input
                            value={prefs.location}
                            onChange={(e) => setPrefs({ ...prefs, location: e.target.value })}
                            placeholder="Bengaluru, India"
                          />
                        </label>
                        <label className="field">
                          <span>Seniority</span>
                          <select
                            value={prefs.seniority}
                            onChange={(e) =>
                              setPrefs({
                                ...prefs,
                                seniority: e.target.value as JobPreferences["seniority"],
                              })
                            }
                          >
                            <option value="auto">Auto from resume</option>
                            <option value="junior">Junior (0–2 years)</option>
                            <option value="mid">Mid-level</option>
                            <option value="senior">Senior</option>
                            <option value="lead">Lead / staff</option>
                          </select>
                          {prefs.seniority === "junior" && (
                            <small className="job-field-hint">
                              0–2 target: 1+ is allowed, 2+ is hidden.
                            </small>
                          )}
                        </label>
                      </div>
                      {prefs.seniority === "junior" && (
                        <label className="job-unknown-toggle">
                          <input
                            type="checkbox"
                            checked={prefs.includeUnknownExperience !== false}
                            onChange={(e) =>
                              setPrefs({
                                ...prefs,
                                includeUnknownExperience: e.target.checked,
                              })
                            }
                          />
                          <span>
                            Include roles with unspecified experience
                            <em>They are labelled “Experience not stated”.</em>
                          </span>
                        </label>
                      )}
                      <label className="field">
                        <span>Extra keywords</span>
                        <input
                          value={prefs.keywords}
                          onChange={(e) => setPrefs({ ...prefs, keywords: e.target.value })}
                          placeholder="Kubernetes, FinOps"
                        />
                      </label>
                      <div className="job-toggles">
                        <label className="remote-toggle">
                          <input
                            type="checkbox"
                            checked={prefs.remoteOnly}
                            onChange={(e) => setPrefs({ ...prefs, remoteOnly: e.target.checked })}
                          />
                          <span className="remote-switch" aria-hidden="true" />
                          <span>
                            Remote only
                            <small>Hide on-site roles</small>
                          </span>
                        </label>
                        <label className="remote-toggle">
                          <input
                            type="checkbox"
                            checked={prefs.includeWorldwide}
                            onChange={(e) =>
                              setPrefs({ ...prefs, includeWorldwide: e.target.checked })
                            }
                          />
                          <span className="remote-switch" aria-hidden="true" />
                          <span>
                            Worldwide remote
                            <small>Turn off for India-only</small>
                          </span>
                        </label>
                        <label className="remote-toggle">
                          <input
                            type="checkbox"
                            checked={prefs.internshipsOnly === true}
                            onChange={(e) =>
                              setPrefs({
                                ...prefs,
                                internshipsOnly: e.target.checked,
                                seniority: e.target.checked ? "junior" : prefs.seniority,
                              })
                            }
                          />
                          <span className="remote-switch" aria-hidden="true" />
                          <span>
                            Internships only
                            <small>Intern, trainee, graduate</small>
                          </span>
                        </label>
                        <label className="remote-toggle">
                          <input
                            type="checkbox"
                            checked={!includeSeen}
                            onChange={(e) => setIncludeSeen(!e.target.checked)}
                          />
                          <span className="remote-switch" aria-hidden="true" />
                          <span>
                            New roles only
                            <small>Hide already-seen jobs</small>
                          </span>
                        </label>
                      </div>
                    </div>

                    {warning && <p className="studio-warning">{warning}</p>}
                    {error && (
                      <p className="studio-error">
                        <AlertCircle size={14} /> {error}
                      </p>
                    )}

                    <button className="btn btn-accent btn-lg studio-analyze" onClick={run}>
                      <Search size={16} />
                      Find my matches
                      <ArrowUpRight size={16} />
                    </button>
                    <p className="studio-fine">
                      <span>
                        Live sources: Remotive, Arbeitnow, Himalayas, Remote OK, Jobicy, We Work
                        Remotely, Working Nomads, Naukri, JobSpy (Indeed) and Lazee.dev (tech
                        roles).{" "}
                        {lazeeConnected ? (
                          "Lazee connected."
                        ) : (
                          <a href="/api/lazee/connect">Connect Lazee</a>
                        )}{" "}
                        Add TheirStack, Hirebase, JSearch, SerpAPI, Careerjet or HasData
                        (Indeed) keys for more portals.
                      </span>
                    </p>
                  </>
                )}

                {stage === "working" && (
                  <div className="studio-progress">
                    <div className="progress-head">
                      <span className="mono">{Math.min(99, Math.round(progress))}%</span>
                      <span className="mono">Job search</span>
                    </div>
                    <div className="progress-track">
                      <span style={{ width: `${progress}%` }} />
                    </div>
                    <div className="progress-current">
                      <Loader2 size={17} className="spin" />
                      <div>
                        <strong>{STEPS[stepIndex].title}</strong>
                        <span>{STEPS[stepIndex].detail}</span>
                      </div>
                    </div>
                    <ol className="progress-steps">
                      {STEPS.map((s, i) => (
                        <li
                          key={s.title}
                          className={i < stepIndex ? "is-done" : i === stepIndex ? "is-current" : ""}
                        >
                          <span className="step-dot">
                            {i < stepIndex ? <Check size={10} /> : <span />}
                          </span>
                          {s.title}
                        </li>
                      ))}
                    </ol>
                    {liveSources.length > 0 && (
                      <div className="live-source-list" aria-live="polite">
                        {liveSources.map((source) => (
                          <span
                            key={source.source}
                            className={`live-source ${source.ok ? "is-ok" : "is-fail"}`}
                            title={source.error || ""}
                          >
                            {source.label}
                            <em>{source.ok ? source.count : "failed"}</em>
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="studio-fine">
                      Sources report in as they finish. Naukri and browser LinkedIn run last.
                    </p>
                  </div>
                )}

                {stage === "ready" && result && (
                  <div className="search-summary">
                    <span className="search-summary-icon">
                      <Sparkles size={18} />
                    </span>
                    <div>
                      <h3>
                        {result.jobs.length} {result.jobs.length === 1 ? "role" : "roles"} worth
                        reviewing
                      </h3>
                      <p>
                        {result.profile.focusLabel} · {strong} strong matches · {result.scanned}{" "}
                        roles scanned in {(result.durationMs / 1000).toFixed(1)}s
                      </p>
                      {searchNotice && (
                        <p className="search-summary-notice">{searchNotice}</p>
                      )}
                    </div>
                    <div className="search-summary-actions">
                      <a href="#job-results" className="btn btn-accent">
                        See matches <ArrowRight size={14} />
                      </a>
                      {(mode === "upload" ? Boolean(file) : pasted.trim().length > 200) && (
                        <button
                          className="btn btn-ghost"
                          onClick={() => void saveCurrentSearch()}
                        >
                          <FileText size={14} /> Save search
                        </button>
                      )}
                      <button className="btn btn-ghost" onClick={resetSearch}>
                        <RefreshCw size={14} /> New search
                      </button>
                    </div>
                  </div>
                )}
              </div>
          </div>
        </section>

        {result && stage === "ready" && (
          <section className="job-results" id="job-results" ref={resultsRef}>
            <div className="shell">
              <div className="job-results-head">
                <div>
                  <span className="eyebrow">
                    <Search size={12} /> Live roles / ranked
                  </span>
                  <h2>Shortlist</h2>
                  <p>
                    Matches for {result.profile.name} · {result.profile.headline}
                  </p>
                  <p className="job-location-note">
                    Target roles: {result.preferences.roles} · Location:{" "}
                    {result.preferences.location || result.profile.location} ·{" "}
                    {result.preferences.includeWorldwide
                      ? "worldwide remote included"
                      : "strict location only"}{" "}
                    ·{" "}
                    {result.preferences.seniority === "auto"
                      ? `${result.profile.seniority} (from resume)`
                      : result.preferences.seniority}
                  </p>
                  {(result.seenHidden ?? 0) > 0 && (
                    <p className="job-location-note">
                      {result.seenHidden} earlier match
                      {result.seenHidden === 1 ? "" : "es"} hidden as already seen · untick{" "}
                      <b>New roles only</b> to include them
                    </p>
                  )}
                </div>
                <div className="job-source-list">
                  {sources.map((s) => (
                    <span key={s.source}>{`${s.label} ${s.count}`}</span>
                  ))}
                </div>
              </div>

              {failedSources.length > 0 && (
                <details className="source-issues">
                  <summary>
                    <TriangleAlert size={14} />
                    {failedSources.length} job source{failedSources.length > 1 ? "s" : ""} couldn’t
                    be reached
                  </summary>
                  <ul>
                    {failedSources.map((s) => (
                      <li key={s.source}>
                        <strong>{s.label}</strong>
                        <span>{s.error || "No response"}</span>
                        {s.source === "jsearch" && (
                          <a
                            href="https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch/pricing"
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            Open JSearch pricing <ExternalLink size={10} />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {result.jobs.length <= 1 && !result.preferences.includeWorldwide && (
                <div className="job-scarce">
                  <Info size={17} />
                  <div>
                    <strong>Strict location is on.</strong>
                    <p>
                      The free job feeds have limited{" "}
                      {result.preferences.location || result.profile.location} inventory. Turn on{" "}
                      <b>Worldwide remote</b>, add a TheirStack/Hirebase/JSearch key, or
                      use the direct searches below.
                    </p>
                  </div>
                </div>
              )}

              {result.preferences.seniority === "junior" && (
                <div className="junior-links">
                  <span>Entry-level search</span>
                  <a
                    href={`https://www.naukri.com/${slug(directQuery)}-fresher-jobs-in-${slug(directCity)}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Naukri fresher <ExternalLink size={11} />
                  </a>
                  <a
                    href={`https://internshala.com/internships/${slug(directQuery)}-internship`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Internshala <ExternalLink size={11} />
                  </a>
                  <a
                    href={`https://unstop.com/jobs?search=${encodeURIComponent(directQuery)}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Unstop <ExternalLink size={11} />
                  </a>
                  <a
                    href={`https://www.freshersworld.com/jobs/jobsearch/${slug(directQuery)}-jobs-in-${slug(directCity)}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Freshersworld <ExternalLink size={11} />
                  </a>
                  <a
                    href={`https://www.naukri.com/campus/jobs?keyword=${encodeURIComponent(directQuery)}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Naukri Campus <ExternalLink size={11} />
                  </a>
                </div>
              )}

              {result.preferences.seniority === "junior" && result.profile.years >= 3 && (
                <div className="job-scarce">
                  <Info size={17} />
                  <div>
                    <strong>
                      Your resume shows about{" "}
                      {result.profile.years < 1
                        ? `${Math.max(1, Math.round(result.profile.years * 12))} months`
                        : `${result.profile.years} years`}
                      .
                    </strong>
                    <p>
                      Junior accepts <b>0–2 year</b> ranges and <b>1+</b> roles, but rejects{" "}
                      <b>2+</b>, mid-level, senior, lead and architect roles. Unknown experience
                      is hidden unless the title is explicitly entry-level. Switch to{" "}
                      <b>Auto</b> or <b>Mid-level</b> for a wider shortlist.
                    </p>
                  </div>
                </div>
              )}

              {allNaukri && (
                <div className="job-scarce">
                  <Info size={17} />
                  <div>
                    <strong>All current matches are from Naukri.</strong>
                    <p>
                      The free global feeds are remote-first and mostly filtered out by strict
                      India. Add <b>TheirStack</b>, <b>Hirebase</b>,{" "}
                      <b>JSearch</b> or <b>Careerjet</b> keys, or use the direct
                      portal searches below for more India inventory.
                    </p>
                  </div>
                </div>
              )}

              <div className="job-filters">
                <label className="job-search-input">
                  <Search size={14} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter by title, company, skill…"
                  />
                </label>
                <label className="job-filter-select">
                  <Filter size={13} />
                  <select value={source} onChange={(e) => setSource(e.target.value)}>
                    <option value="all">All sources</option>
                    {sources.map((s) => (
                      <option value={s.source} key={s.source}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="job-filter-select">
                  <Sparkles size={13} />
                  <select
                    value={minMatch}
                    onChange={(e) => setMinMatch(Number(e.target.value))}
                  >
                    <option value={0}>Any match</option>
                    <option value={60}>60%+</option>
                    <option value={70}>70%+</option>
                    <option value={80}>80%+</option>
                  </select>
                </label>
                <label className="job-filter-select">
                  <Clock size={13} />
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as "match" | "newest")}
                  >
                    <option value="match">Best match</option>
                    <option value="newest">Newest</option>
                  </select>
                </label>
              </div>

              {(extraSkills.length > 0 || skillNotice) && (
                <div className="skill-bank">
                  <span>
                    Added skills{" "}
                    <small>(matching only — never added to your resume)</small>
                  </span>
                  <div className="skill-bank-list">
                    {extraSkills.map((skill) => (
                      <button
                        key={skill}
                        type="button"
                        className="skill-chip"
                        onClick={() => removeBankSkill(skill)}
                        title="Remove from matching"
                      >
                        {skill} <X size={10} />
                      </button>
                    ))}
                    {skillNotice && <em className="skill-notice">{skillNotice}</em>}
                  </div>
                </div>
              )}

              <div className="direct-search">
                <span>Search directly</span>
                <a
                  href={`https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(
                    directQuery,
                  )}&location=${encodeURIComponent(directLocation)}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  LinkedIn <ExternalLink size={11} />
                </a>
                <a
                  href={`https://${
                    /india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon/i.test(
                      directLocation,
                    )
                      ? "in."
                      : ""
                  }indeed.com/jobs?q=${encodeURIComponent(directQuery)}&l=${encodeURIComponent(
                    directLocation,
                  )}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Indeed <ExternalLink size={11} />
                </a>
                <a
                  href={`https://www.naukri.com/${slug(directQuery)}-jobs-in-${slug(directCity)}`}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Naukri <ExternalLink size={11} />
                </a>
                <em>
                  Direct links. Naukri is fetched through the self-hosted MCP scraper.
                  LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Foundit, TimesJobs, Shine,
                  Hirist, Instahyre, Cutshort and Wellfound open their own searches. Add
                  TheirStack, Hirebase, JSearch, SerpAPI, Careerjet or HasData
                  (Indeed) keys for automatic fetching.
                </em>
              </div>

              <details className="more-portals">
                <summary>
                  More portals <span>{portalLinks.length} direct searches</span>
                </summary>
                <div className="portal-grid">
                  {portalLinks.map((portal) => (
                    <a
                      key={portal.label}
                      href={portal.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {portal.label} <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              </details>

              {result.profile.name.trim().toLowerCase() === "your name" && (
                <div className="job-scarce">
                  <Info size={17} />
                  <div>
                    <strong>We couldn’t read a name from this resume.</strong>
                    <p>
                      The PDF may be scanned or template-based. Upload a text-based PDF, or paste
                      the resume text, so the matching has your real experience to work with.
                    </p>
                  </div>
                </div>
              )}

              {filtered.length === 0 ? (
                <div className="job-empty">
                  <Search size={22} />
                  <h3>
                    {result.jobs.length === 0 && (result.seenHidden ?? 0) > 0
                      ? "All current matches were already seen."
                      : result.preferences.seniority !== "auto"
                        ? `No ${result.preferences.seniority}-level roles passed these filters.`
                        : "No roles passed these filters."}
                  </h3>
                  <p>
                    {result.jobs.length === 0 && (result.seenHidden ?? 0) > 0
                      ? "Untick New roles only and run the search again to revisit them."
                      : "Try Auto (from your resume) or Mid-level, widen the location, or turn on Worldwide remote."}
                  </p>
                </div>
              ) : (
                <div className="job-grid">
                  {filtered.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      application={appFor(job)}
                      onOpen={() => {
                        const app = appFor(job);
                        if (app) openSaved(app);
                      }}
                      onPrepare={() => openKit(job, job.match)}
                      onAddSkill={addMissingSkill}
                      addingSkill={skillBusy}
                    />
                  ))}
                </div>
              )}

              <div className="job-attribution">
                Live roles from{" "}
                {sources.map((s, i) => (
                  <span key={s.source}>
                    <a href={SOURCE_LINKS[s.source] || "#"} target="_blank" rel="noreferrer noopener">
                      {s.label}
                    </a>
                    {i < sources.length - 1 ? ", " : ""}
                  </span>
                ))}
                . Applications are completed on the employer's site.
              </div>

            </div>
          </section>
        )}
        {(alerts.length > 0 || (result && stage === "ready")) && (
          <section className="job-alerts-standalone" id="job-alerts">
            <div className="shell">
              <div className="job-alerts-head">
                <h2>Job alerts</h2>
                <p>
                  Re-runs this search on a schedule. New roles arrive as an Excel sheet with
                  apply links, best match first.
                </p>
              </div>

              {result && stage === "ready" && (
                <div className="job-alert-form">
                  <label className="field">
                    <span>Send to</span>
                    <input
                      type="email"
                      value={alertEmail}
                      onChange={(event) => setAlertEmail(event.target.value)}
                      placeholder={result.profile.email || "you@example.com"}
                    />
                  </label>
                  <label className="field">
                    <span>Every</span>
                    <select
                      value={alertHours}
                      onChange={(event) => setAlertHours(Number(event.target.value))}
                    >
                      {[1, 3, 6, 12, 24].map((hours) => (
                        <option value={hours} key={hours}>
                          {hours} hour{hours === 1 ? "" : "s"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Min match</span>
                    <select
                      value={alertMin}
                      onChange={(event) => setAlertMin(Number(event.target.value))}
                    >
                      {[55, 65, 75, 85].map((value) => (
                        <option value={value} key={value}>
                          {value}%+
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Rows</span>
                    <select
                      value={alertLimit}
                      onChange={(event) => setAlertLimit(Number(event.target.value))}
                    >
                      {[10, 25, 50].map((value) => (
                        <option value={value} key={value}>
                          Up to {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="btn btn-accent"
                    type="button"
                    onClick={createAlert}
                    disabled={alertBusy === "create"}
                  >
                    {alertBusy === "create" ? (
                      <Loader2 className="spin" size={15} />
                    ) : (
                      <Mail size={15} />
                    )}
                    Create alert
                  </button>
                  <p className="job-alert-window">
                    <Clock size={12} /> Digests are held for the evening window (default
                    6pm–9pm IST). The interval controls how often the search is checked, not
                    the delivery hour.
                  </p>
                </div>
              )}

              {(alertNotice || alertError) && (
                <p className={alertError ? "job-alert-note is-error" : "job-alert-note"}>
                  {alertError ? <AlertCircle size={14} /> : <Check size={14} />}
                  {alertError || alertNotice}
                </p>
              )}

              {alerts.length > 0 && (
                <div className="job-alert-list">
                  {alerts.map((alert) => (
                    <article className="job-alert-row" key={alert.id}>
                      <div className="job-alert-main">
                        <div className="job-alert-title">
                          <Mail size={14} />
                          <strong>{alert.email}</strong>
                          <span className={`alert-state ${alert.active ? "is-on" : "is-off"}`}>
                            {alert.active ? "active" : "paused"}
                          </span>
                        </div>
                        <p>
                          Every {alert.intervalHours}h · delivers {alertWindowLabel(alert)} ·{" "}
                          {alert.minMatch}%+ match · up to {alert.limit} rows ·{" "}
                          {alert.candidateName}
                        </p>
                        <p className="job-alert-meta">
                          {alert.lastStatus === "sent" && alert.lastRunAt
                            ? `Last sent ${relative(alert.lastRunAt)} · ${alert.sentCount} roles emailed`
                            : alert.lastStatus === "saved" && alert.lastRunAt
                              ? "Sheet saved; email transport is not configured."
                              : alert.lastStatus === "failed" && alert.lastRunAt
                                ? `Last send failed${alert.lastError ? `: ${alert.lastError}` : ""}`
                                : alert.lastStatus === "empty" && alert.lastRunAt
                                  ? "Last run found no new roles."
                                  : "No sheet sent yet."}
                          {" · "}
                          {alert.active
                            ? `Next ${new Date(alert.nextRunAt).toLocaleString(undefined, {
                                month: "short",
                                day: "numeric",
                                hour: "numeric",
                                minute: "2-digit",
                              })}`
                            : "Paused"}
                        </p>
                      </div>
                      <div className="job-alert-actions">
                        <button
                          type="button"
                          onClick={() => runAlertNow(alert)}
                          disabled={alertBusy === alert.id}
                        >
                          {alertBusy === alert.id ? (
                            <Loader2 className="spin" size={13} />
                          ) : (
                            <RefreshCw size={13} />
                          )}
                          Run now
                        </button>
                        {alert.hasSheet && (
                          <button type="button" onClick={() => downloadSheet(alert)}>
                            <FileSpreadsheet size={13} /> Sheet
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleAlert(alert)}
                          aria-label={alert.active ? "Pause alert" : "Resume alert"}
                        >
                          {alert.active ? <Pause size={13} /> : <Play size={13} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeAlert(alert)}
                          aria-label="Delete alert"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {applications.length > 0 && (
          <section className="applications-standalone" id="applications">
            <div className="shell">
                <div className="applications-head">
                  <div>
                    <span className="eyebrow">
                      <Briefcase size={12} /> Applications
                    </span>
                    <h2>Applications</h2>
                  </div>
                  <div className="applications-filter">
                    <a className="btn btn-ghost" href="/api/applications/export.csv">
                      <Download size={13} /> Export CSV
                    </a>
                    <select
                      value={appFilter}
                      onChange={(e) => setAppFilter(e.target.value as typeof appFilter)}
                    >
                      <option value="all">All ({applications.length})</option>
                      {APPLICATION_STATUSES.map((status) => (
                        <option value={status} key={status}>
                          {status} ({applications.filter((a) => a.status === status).length})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredApps.length === 0 ? (
                  <p className="applications-empty">
                    No applications prepared yet. Choose a role above and prepare the kit.
                  </p>
                ) : (
                  <div className="applications-list">
                    {filteredApps.map((app) => (
                      <article className="application-row" key={app.id}>
                        <div className="application-main">
                          <div>
                            <h3>{app.job.title}</h3>
                            <p>
                              {app.job.company} · {app.job.location || "Location not specified"}
                            </p>
                          </div>
                          <span className="application-match">{app.match}%</span>
                        </div>
                        <div className="application-side">
                          <StatusPill status={app.status} />
                          <select
                            value={app.status}
                            onChange={(e) =>
                              changeStatus(app, e.target.value as ApplicationStatus)
                            }
                            aria-label="Application status"
                          >
                            {APPLICATION_STATUSES.map((s) => (
                              <option value={s} key={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          <button className="btn btn-ghost" onClick={() => openSaved(app)}>
                            View kit
                          </button>
                          <a
                            className="application-open"
                            href={app.job.url}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            Apply <ExternalLink size={12} />
                          </a>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
            </div>
          </section>
        )}
      </main>

      {activeJob && (
        <div className="kit-overlay" onClick={() => setActiveJob(null)}>
          <div className="kit-panel" onClick={(e) => e.stopPropagation()}>
            <header className="kit-head">
              <div>
                <span className="eyebrow">
                  <Sparkles size={12} /> Application kit
                </span>
                <h2>{activeJob.title}</h2>
                <p>
                  {activeJob.company} · {activeJob.location} · {activeMatch}% match
                </p>
              </div>
              <button
                className="icon-btn"
                onClick={() => setActiveJob(null)}
                aria-label="Close application kit"
              >
                <X size={16} />
              </button>
            </header>

            <div className="kit-body">
              {kitLoading ? (
                <div className="kit-loading">
                  <Loader2 className="spin" size={20} />
                  <p>Writing a cover letter from your resume…</p>
                </div>
              ) : activeApp ? (
                <>
                  <div className="kit-highlights">
                    {activeApp.highlights.map((highlight) => (
                      <span key={highlight}>
                        <Check size={12} /> {highlight}
                      </span>
                    ))}
                  </div>

                  <label className="kit-letter">
                    <span>Cover letter</span>
                    <textarea
                      value={coverDraft}
                      onChange={(e) => setCoverDraft(e.target.value)}
                      rows={12}
                    />
                  </label>

                  <div className="kit-actions">
                    <button className="btn btn-ghost" onClick={copyCover}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? "Copied" : "Copy letter"}
                    </button>
                    <button
                      className="btn btn-ghost"
                      onClick={() => saveKit(undefined, coverDraft)}
                    >
                      Save letter
                    </button>
                    <a
                      className="btn btn-accent"
                      href={activeJob.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      Open application <ExternalLink size={14} />
                    </a>
                  </div>

                  <div className="kit-status">
                    <div>
                      <span>Status</span>
                      <select
                        value={activeApp.status}
                        onChange={(e) =>
                          saveKit(e.target.value as ApplicationStatus, coverDraft)
                        }
                      >
                        {APPLICATION_STATUSES.map((s) => (
                          <option value={s} key={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p>
                      You submit on the employer's site. Mark it applied once it is sent.
                      {savedNotice && <strong> {savedNotice}.</strong>}
                    </p>
                  </div>

                  <div className="kit-outreach">
                    <div className="kit-outreach-head">
                      <span>
                        <Mail size={13} /> Send to recruiter
                      </span>
                      <small>from the studio mailbox</small>
                    </div>
                    <div className="kit-outreach-templates">
                      <select
                        value=""
                        onChange={(event) => applyTemplate(event.target.value)}
                        aria-label="Load an email template"
                      >
                        <option value="">Load template…</option>
                        {templates.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="kit-outreach-save"
                        onClick={() => void saveOutreachTemplate()}
                        disabled={!outreachSubject.trim()}
                      >
                        Save as template
                      </button>
                    </div>
                    <div className="kit-outreach-fields">
                      <input
                        type="email"
                        value={outreachTo}
                        onChange={(event) => setOutreachTo(event.target.value)}
                        placeholder="recruiter@company.com"
                        autoComplete="off"
                      />
                      <input
                        type="text"
                        value={outreachSubject}
                        onChange={(event) => setOutreachSubject(event.target.value)}
                        placeholder="Subject"
                      />
                    </div>
                    <textarea
                      rows={5}
                      value={outreachBody}
                      onChange={(event) => setOutreachBody(event.target.value)}
                      placeholder="Short, specific note grounded in your resume…"
                    />
                    <div className="kit-actions">
                      <button
                        className="btn btn-accent"
                        onClick={sendOutreachEmail}
                        disabled={
                          outreachBusy ||
                          !outreachTo.trim() ||
                          !outreachSubject.trim() ||
                          outreachBody.trim().length < 20
                        }
                      >
                        {outreachBusy ? (
                          <Loader2 className="spin" size={14} />
                        ) : (
                          <Mail size={14} />
                        )}
                        {outreachBusy ? "Sending…" : "Send email"}
                      </button>
                    </div>
                    {outreachNotice && <p className="kit-outreach-notice">{outreachNotice}</p>}
                    {activeApp.outreach?.length ? (
                      <ul className="kit-outreach-history">
                        {activeApp.outreach
                          .slice(-4)
                          .reverse()
                          .map((item) => (
                            <li key={item.id}>
                              <span className={`dot ${item.status}`} />
                              <span className="to">{item.to}</span>
                              <time>{new Date(item.sentAt).toLocaleString()}</time>
                              {item.openedAt && (
                                <span className="flag">
                                  opened{item.openCount && item.openCount > 1 ? ` ×${item.openCount}` : ""}
                                </span>
                              )}
                              {item.repliedAt ? (
                                <strong className="replied">replied</strong>
                              ) : item.status === "sent" ? (
                                <button
                                  type="button"
                                  className="kit-outreach-reply"
                                  onClick={() => markOutreachReply(item)}
                                  disabled={outreachBusy}
                                >
                                  Mark replied
                                </button>
                              ) : (
                                <strong>{item.status}</strong>
                              )}
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="kit-outreach-notice">
                        No outreach sent yet.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="studio-error">
                  <AlertCircle size={14} /> {error || "Could not prepare this application."}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
