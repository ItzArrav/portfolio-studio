import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { extractResume, hasLlm } from "./rag.js";
import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type JobApplication,
  type JobRun,
  type MatchedJob,
} from "../src/shared/jobs.js";
import { searchJobs, generateCoverLetter } from "./jobs.js";
import { buildTailoredResume } from "./resume.js";
import {
  saveRun,
  getRun,
  listApplications,
  saveApplication,
  updateApplication,
} from "./jobStore.js";
import {
  createJobAlert,
  deleteJobAlert,
  getJobAlertSheet,
  listJobAlerts,
  runJobAlert,
  startJobAlertScheduler,
  updateJobAlert,
} from "./jobAlerts.js";
import {
  addAllowlistEmail,
  authenticate,
  clearSessionCookie,
  createUserByAdmin,
  deleteUserByAdmin,
  initAuth,
  isSuperadmin,
  listAllowlist,
  listUsers,
  primaryUsername,
  register,
  removeAllowlistEmail,
  sessionUser,
  setSessionCookie,
  updateUserByAdmin,
  type UserRole,
} from "./auth.js";

const PORT = Number(process.env.PORT || 3002);
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_URL = (
  process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3002}`
).replace(/\/$/, "");
const STUDIO_KEY = process.env.STUDIO_KEY || "";
const isProd = process.env.NODE_ENV === "production";

if (!STUDIO_KEY) console.log("[server] no shared STUDIO_KEY — access uses account sessions");
if (!hasLlm()) console.warn("[server] No LLM key found — using deterministic fallback generation and local embeddings.");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "6mb" }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (req.path.startsWith("/api")) res.setHeader("Cache-Control", "no-store");
  next();
});

/* ----------------------------- helpers ----------------------------- */

const buckets = new Map<string, { count: number; reset: number }>();
function rateLimit(name: string, max: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || "unknown";
    const key = `${name}:${ip}`;
    const now = Date.now();
    const entry = buckets.get(key);
    if (!entry || entry.reset < now) {
      buckets.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    entry.count++;
    if (entry.count > max) {
      res.status(429).json({
        error: "Too many requests. Give it a minute and try again.",
        retryAfter: Math.ceil((entry.reset - now) / 1000),
      });
      return;
    }
    next();
  };
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function isStudio(req: express.Request): boolean {
  if (sessionUser(req)) return true;
  // The shared key is an opt-in machine credential, not a browser login.
  if (process.env.ALLOW_STUDIO_KEY !== "true" || !STUDIO_KEY) return false;
  const key = String(req.header("x-studio-key") || "");
  return safeEqual(key, STUDIO_KEY);
}

/** Data owner for the current session. Machine-key access maps to the primary account. */
function ownerOf(req: express.Request): string {
  return sessionUser(req)?.username || primaryUsername();
}

function requireStudio(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!isStudio(req)) {
    res.status(401).json({ error: "Studio access key required." });
    return;
  }
  next();
}

function requireSuperadmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!isSuperadmin(req)) {
    res.status(403).json({ error: "Superadmin access required." });
    return;
  }
  next();
}

const ah =
  (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if ([".pdf", ".docx", ".doc", ".txt", ".md", ".markdown", ".rtf"].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type. Use PDF, DOCX, TXT or MD."));
    }
  },
});

/* ------------------------- application helpers ---------------------- */

function jobSnapshot(job: MatchedJob) {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    remote: job.remote,
    salary: job.salary,
    description: job.description,
    url: job.url,
    source: job.source,
    sourceLabel: job.sourceLabel,
    sourceUrl: job.sourceUrl,
    postedAt: job.postedAt,
    tags: job.tags,
    locationRestrictions: job.locationRestrictions,
    experience: job.experience,
    experienceMin: job.experienceMin,
    experienceMax: job.experienceMax,
  };
}

/** Build (or reuse) the application kit for one job. Does not persist. */
async function buildApplication(
  run: JobRun,
  job: MatchedJob,
  owner: string,
  existing?: JobApplication,
  regenerate = false,
): Promise<JobApplication> {
  if (existing && !regenerate) return existing;

  const kit = await generateCoverLetter(run, job);
  const now = new Date().toISOString();
  return {
    id: existing?.id || nanoid(14),
    runId: run.id,
    owner,
    job: jobSnapshot(job),
    match: job.match,
    matchedSkills: job.matchedSkills,
    coverLetter: kit.coverLetter,
    highlights: kit.highlights,
    status: existing?.status || ("prepared" as ApplicationStatus),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    appliedAt: existing?.appliedAt,
  };
}

/** Run async work over a list with a small concurrency cap. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}

/* ------------------------------ API -------------------------------- */

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    llm: hasLlm(),
    time: new Date().toISOString(),
  });
});

app.get("/api/auth/me", (req, res) => {
  const user = sessionUser(req);
  if (!user) {
    res.status(401).json({ error: "Not signed in." });
    return;
  }
  res.json({ user });
});

app.post(
  "/api/auth/login",
  rateLimit("auth-login", 10, 15 * 60 * 1000),
  ah(async (req, res) => {
    const username = String(req.body?.username || "").slice(0, 120);
    const password = String(req.body?.password || "").slice(0, 200);
    if (!username.trim() || !password) {
      res.status(400).json({ error: "Enter your username and password." });
      return;
    }
    const user = authenticate(username, password);
    if (!user) {
      res.status(401).json({ error: "Wrong username or password." });
      return;
    }
    setSessionCookie(res, user);
    console.log(`[auth] signed in ${user.username}`);
    res.json({ user: { id: user.id, username: user.username, role: user.role } });
  }),
);

app.post(
  "/api/auth/register",
  rateLimit("auth-register", 8, 60 * 60 * 1000),
  ah(async (req, res) => {
    const username = String(req.body?.username || "").slice(0, 120);
    const password = String(req.body?.password || "").slice(0, 200);
    const email = String(req.body?.email || "").slice(0, 160);
    const created = await register(username, password, email);
    if (!created.user) {
      res.status(400).json({ error: created.error || "Could not create the account." });
      return;
    }
    setSessionCookie(res, created.user);
    res.json({
      user: {
        id: created.user.id,
        username: created.user.username,
        role: created.user.role,
      },
    });
  }),
);

app.post("/api/auth/logout", (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get("/api/admin/users", requireSuperadmin, (_req, res) => {
  res.json({ users: listUsers() });
});

app.post(
  "/api/admin/users",
  requireSuperadmin,
  rateLimit("admin-users-create", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    const role = req.body?.role === "superadmin" ? "superadmin" : "user";
    const created = await createUserByAdmin({
      username: String(req.body?.username || ""),
      password: String(req.body?.password || ""),
      role: role as UserRole,
      email: String(req.body?.email || ""),
    });
    if (!created.user) {
      res.status(400).json({ error: created.error || "Could not create the user." });
      return;
    }
    res.json({ user: created.user });
  }),
);

app.patch(
  "/api/admin/users/:id",
  requireSuperadmin,
  ah(async (req, res) => {
    const actor = sessionUser(req);
    if (!actor) {
      res.status(401).json({ error: "Not signed in." });
      return;
    }
    const role =
      req.body?.role === "superadmin" || req.body?.role === "user"
        ? (req.body.role as UserRole)
        : undefined;
    const updated = await updateUserByAdmin(actor, String(req.params.id), {
      role,
      active: typeof req.body?.active === "boolean" ? req.body.active : undefined,
      password:
        typeof req.body?.password === "string" ? req.body.password : undefined,
    });
    if (!updated.user) {
      res.status(400).json({ error: updated.error || "Could not update the user." });
      return;
    }
    res.json({ user: updated.user });
  }),
);

app.delete(
  "/api/admin/users/:id",
  requireSuperadmin,
  ah(async (req, res) => {
    const actor = sessionUser(req);
    if (!actor) {
      res.status(401).json({ error: "Not signed in." });
      return;
    }
    const result = await deleteUserByAdmin(actor, String(req.params.id));
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  }),
);

app.get("/api/admin/allowlist", requireSuperadmin, (_req, res) => {
  res.json({ entries: listAllowlist() });
});

app.post(
  "/api/admin/allowlist",
  requireSuperadmin,
  rateLimit("admin-allowlist", 60, 60 * 60 * 1000),
  ah(async (req, res) => {
    const actor = sessionUser(req);
    if (!actor) {
      res.status(401).json({ error: "Not signed in." });
      return;
    }
    const result = await addAllowlistEmail({
      email: String(req.body?.email || ""),
      note: typeof req.body?.note === "string" ? req.body.note : "",
      addedBy: actor.username,
    });
    if (!result.entry) {
      res.status(400).json({ error: result.error || "Could not add that email." });
      return;
    }
    res.json({ entry: result.entry });
  }),
);

app.delete(
  "/api/admin/allowlist/:email",
  requireSuperadmin,
  ah(async (req, res) => {
    const result = await removeAllowlistEmail(String(req.params.email || ""));
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  "/api/jobs/search",
  requireStudio,
  rateLimit("jobs-search", 8, 60 * 60 * 1000),
  upload.single("resume"),
  ah(async (req, res) => {
    const started = Date.now();
    let resumeText = "";
    let filename = "pasted-resume.txt";
    if (req.file) {
      filename = req.file.originalname.slice(0, 120);
      try {
        resumeText = await extractResume(req.file.buffer, req.file.originalname);
      } catch (err) {
        res.status(422).json({ error: (err as Error).message });
        return;
      }
    } else if (typeof req.body?.resumeText === "string" && req.body.resumeText.trim().length > 200) {
      resumeText = req.body.resumeText.replace(/\r\n?/g, "\n").trim().slice(0, 60_000);
    } else {
      res.status(400).json({ error: "Add a resume file or paste at least a few lines of resume text." });
      return;
    }

    const seniorityRaw = String(req.body?.seniority || "auto");
    const result = await searchJobs(resumeText, {
      roles: String(req.body?.roles || ""),
      location: String(req.body?.location || ""),
      remoteOnly: String(req.body?.remoteOnly ?? "false") === "true",
      includeWorldwide: String(req.body?.includeWorldwide ?? "true") !== "false",
      seniority: (["auto", "junior", "mid", "senior", "lead"] as const).includes(
        seniorityRaw as any,
      )
        ? (seniorityRaw as any)
        : "auto",
      keywords: String(req.body?.keywords || ""),
    });

    const id = nanoid(16);
    const run = {
      ...result.run,
      id,
      owner: ownerOf(req),
      createdAt: new Date().toISOString(),
      jobs: result.jobs,
      sources: result.sources,
      scanned: result.scanned,
      durationMs: result.durationMs,
    };
    await saveRun(run);
    console.log(
      `[jobs] ${id} · ${result.scanned} scanned · ${result.jobs.length} matches · ${result.durationMs}ms · ${filename}`,
    );
    res.json({
      result: {
        runId: id,
        createdAt: run.createdAt,
        profile: result.profile,
        preferences: result.preferences,
        jobs: result.jobs,
        sources: result.sources,
        scanned: result.scanned,
        durationMs: result.durationMs,
      },
    });
  }),
);

app.post(
  "/api/resume/build",
  requireStudio,
  rateLimit("resume-build", 10, 60 * 60 * 1000),
  upload.single("resume"),
  ah(async (req, res) => {
    let resumeText = "";
    let filename = "pasted-resume.txt";
    if (req.file) {
      filename = req.file.originalname.slice(0, 120);
      try {
        resumeText = await extractResume(req.file.buffer, req.file.originalname);
      } catch (err) {
        res.status(422).json({ error: (err as Error).message });
        return;
      }
    } else if (
      typeof req.body?.resumeText === "string" &&
      req.body.resumeText.trim().length > 200
    ) {
      resumeText = req.body.resumeText.replace(/\r\n?/g, "\n").trim().slice(0, 60_000);
    } else {
      res.status(400).json({ error: "Add your base resume or paste at least a few lines." });
      return;
    }

    const jobDescription = String(req.body?.jobDescription || "").trim().slice(0, 20_000);
    if (jobDescription.length < 80) {
      res.status(400).json({ error: "Paste the job description (at least a few lines)." });
      return;
    }

    try {
      const result = await buildTailoredResume({
        resumeText,
        jobDescription,
        targetRole: String(req.body?.targetRole || "").trim().slice(0, 120),
        company: String(req.body?.company || "").trim().slice(0, 120),
        latestProjectName: String(req.body?.latestProjectName || "").trim().slice(0, 160),
        latestProjectTech: String(req.body?.latestProjectTech || "").trim().slice(0, 500),
        latestProjectDetails: String(req.body?.latestProjectDetails || "").trim().slice(0, 4_000),
        latestProjectLink: String(req.body?.latestProjectLink || "").trim().slice(0, 500),
      });
      console.log(
        `[resume] ${filename} · JD ${jobDescription.length} chars · ATS ${result.resume.target.atsScore} · llm=${result.meta.llm}`,
      );
      res.json(result);
    } catch (err) {
      console.error("[resume] build failed:", (err as Error).message);
      res.status(500).json({ error: "Could not build the resume. Please try again." });
    }
  }),
);

app.post(
  "/api/jobs/cover",
  requireStudio,
  rateLimit("jobs-cover", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    const runId = String(req.body?.runId || "");
    const jobId = String(req.body?.jobId || "");
    const run = await getRun(runId, ownerOf(req));
    if (!run) {
      res.status(404).json({ error: "That search has expired. Run it again." });
      return;
    }
    const job = run.jobs.find((j) => j.id === jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found in this search." });
      return;
    }

    const existing = (await listApplications(ownerOf(req))).find((app) => app.job.url === job.url);
    if (existing && !req.body?.regenerate) {
      res.json({ application: existing });
      return;
    }

    const application = await buildApplication(
      run,
      job,
      ownerOf(req),
      existing,
      Boolean(req.body?.regenerate),
    );
    await saveApplication(application);
    res.json({ application });
  }),
);

app.post(
  "/api/applications/auto",
  requireStudio,
  rateLimit("applications-auto", 6, 60 * 60 * 1000),
  ah(async (req, res) => {
    const runId = String(req.body?.runId || "");
    const run = await getRun(runId, ownerOf(req));
    if (!run) {
      res.status(404).json({ error: "That search has expired. Run it again." });
      return;
    }

    const minMatch = Math.min(100, Math.max(0, Number(req.body?.minMatch) || 70));
    const limit = Math.min(8, Math.max(1, Number(req.body?.limit) || 5));
    const existing = await listApplications(ownerOf(req));
    const byUrl = new Map(existing.map((app) => [app.job.url, app]));
    const alreadySent = new Set(
      existing
        .filter((app) => ["applied", "interview", "offer"].includes(app.status))
        .map((app) => app.job.url),
    );

    const candidates = run.jobs
      .filter((job) => /^https?:\/\//i.test(job.url || ""))
      .filter((job) => !alreadySent.has(job.url))
      .filter((job) => job.match >= minMatch)
      .slice()
      .sort((a, b) => b.match - a.match)
      .slice(0, limit);

    let failed = 0;
    const results = await mapLimit(candidates, 3, async (job) => {
      const prior = byUrl.get(job.url);
      try {
        const application = await buildApplication(run, job, ownerOf(req), prior);
        return { application, fresh: !prior };
      } catch (err) {
        failed += 1;
        console.warn(`[auto-apply] skipped ${job.company} / ${job.title}:`, (err as Error).message);
        return null;
      }
    });

    const ready = results.filter(
      (item): item is { application: JobApplication; fresh: boolean } => Boolean(item),
    );
    let created = 0;
    let reused = 0;
    for (const { application, fresh } of ready) {
      if (fresh) {
        await saveApplication(application);
        created += 1;
      } else {
        reused += 1;
      }
    }

    console.log(
      `[auto-apply] run ${runId} · ${candidates.length} candidates · ${created} prepared · ${reused} reused · ${failed} failed`,
    );
    res.json({
      applications: ready.map((item) => item.application),
      considered: candidates.length,
      created,
      reused,
      failed,
      minMatch,
      limit,
    });
  }),
);

app.get("/api/applications", requireStudio, ah(async (req, res) => {
  res.json({ applications: await listApplications(ownerOf(req)) });
}));

app.patch(
  "/api/applications/:id",
  requireStudio,
  ah(async (req, res) => {
    const status = req.body?.status;
    if (status && !APPLICATION_STATUSES.includes(status)) {
      res.status(400).json({ error: "Unknown application status." });
      return;
    }
    const updated = await updateApplication(
      String(req.params.id),
      {
        status: status as ApplicationStatus | undefined,
        coverLetter:
          typeof req.body?.coverLetter === "string" ? req.body.coverLetter : undefined,
      },
      ownerOf(req),
    );
    if (!updated) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    res.json({ application: updated });
  }),
);

/* --------------------------- job alerts ---------------------------- */

app.get("/api/job-alerts", requireStudio, ah(async (req, res) => {
  res.json({ alerts: await listJobAlerts(ownerOf(req)) });
}));

app.post(
  "/api/job-alerts",
  requireStudio,
  rateLimit("job-alerts-create", 10, 60 * 60 * 1000),
  ah(async (req, res) => {
    const runId = String(req.body?.runId || "");
    const run = await getRun(runId, ownerOf(req));
    if (!run) {
      res.status(404).json({ error: "Run the job search again before creating an alert." });
      return;
    }
    const alert = await createJobAlert({
      owner: ownerOf(req),
      email: typeof req.body?.email === "string" ? req.body.email : "",
      resumeText: run.resumeText,
      profile: run.profile,
      preferences: run.preferences,
      intervalHours: req.body?.intervalHours,
      minMatch: req.body?.minMatch,
      limit: req.body?.limit,
    });
    console.log(
      `[job-alerts] created ${alert.id} · ${alert.email} · every ${alert.intervalHours}h · min ${alert.minMatch}%`,
    );
    res.json({ alert });
  }),
);

app.patch(
  "/api/job-alerts/:id",
  requireStudio,
  ah(async (req, res) => {
    const alert = await updateJobAlert(
      String(req.params.id),
      {
        active: typeof req.body?.active === "boolean" ? req.body.active : undefined,
        intervalHours: req.body?.intervalHours,
        minMatch: req.body?.minMatch,
        limit: req.body?.limit,
      },
      ownerOf(req),
    );
    if (!alert) {
      res.status(404).json({ error: "Job alert not found." });
      return;
    }
    res.json({ alert });
  }),
);

app.delete(
  "/api/job-alerts/:id",
  requireStudio,
  ah(async (req, res) => {
    const removed = await deleteJobAlert(String(req.params.id), ownerOf(req));
    if (!removed) {
      res.status(404).json({ error: "Job alert not found." });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  "/api/job-alerts/:id/run",
  requireStudio,
  rateLimit("job-alerts-run", 12, 60 * 60 * 1000),
  ah(async (req, res) => {
    const result = await runJobAlert(String(req.params.id), ownerOf(req));
    res.json(result);
  }),
);

app.get(
  "/api/job-alerts/:id/sheet",
  requireStudio,
  ah(async (req, res) => {
    const sheet = await getJobAlertSheet(String(req.params.id), ownerOf(req));
    if (!sheet) {
      res.status(404).json({ error: "No sheet has been generated for this alert yet." });
      return;
    }
    res.download(sheet.file, sheet.name);
  }),
);

/* ---------------------------- static app ---------------------------- */

const dist = path.resolve("dist");
// Account gate for the Studio UI. API routes enforce their own auth.
app.use((req, res, next) => {
  if (
    req.method === "GET" &&
    (req.path === "/studio" || req.path.startsWith("/studio/")) &&
    !isStudio(req)
  ) {
    res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl)}`);
    return;
  }
  next();
});

if (fs.existsSync(dist)) {
  app.use(
    express.static(dist, {
      index: false,
      maxAge: "1y",
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  app.use((req, res, next) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || req.path.startsWith("/api")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

app.use(
  (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[server] error:", err.message);
    if (res.headersSent) return;
    const message =
      err instanceof multer.MulterError
        ? err.code === "LIMIT_FILE_SIZE"
          ? "That file is over 8 MB. Try a smaller PDF."
          : "Upload failed. Try a PDF or DOCX under 8 MB."
        : err.message || "Something went wrong.";
    res.status(400).json({ error: message });
  },
);

async function start() {
  await initAuth();
  app.listen(PORT, HOST, () => {
    console.log(`[server] ${isProd ? "production" : "development"} on http://${HOST}:${PORT}`);
    console.log(`[server] public url ${PUBLIC_URL}`);
  });
  startJobAlertScheduler();
}

start().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
