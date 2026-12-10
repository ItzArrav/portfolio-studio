import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { extractResume, hasLlm } from "./rag.js";
import {
  amazonProduct,
  amazonSearch,
  googleMapsSearch,
  googleSerp,
  hasHasData,
  HasDataError,
  scrapeWeb,
  zillowListing,
  zillowProperty,
} from "./hasdata.js";
import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type JobApplication,
  type JobPreferences,
  type JobRun,
  type MatchedJob,
} from "../src/shared/jobs.js";
import { tailoredResumeSchema } from "../src/shared/resume.js";
import { scanResume, searchJobs, generateCoverLetter } from "./jobs.js";
import { buildTailoredResume } from "./resume.js";
import { generateResumePdf } from "./resumePdf.js";
import {
  saveRun,
  getRun,
  getApplication,
  listRuns,
  listApplications,
  markOutreachOpened,
  markOutreachReplied,
  saveApplication,
  updateApplication,
} from "./jobStore.js";
import { hasMailTransport, sendMail, textToHtml } from "./mailer.js";
import {
  healthReportStatus,
  sendHealthReport,
  startHealthReportScheduler,
} from "./healthReport.js";
import { getPreferences, savePreferences } from "./userPrefs.js";
import { clearSeenJobs } from "./seenJobs.js";
import {
  handleLazeeCallback,
  hasLazeeConnection,
  lazeeConnectUrl,
  lazeeStatus,
} from "./lazee.js";
import { getClickStats, recordClick } from "./applyClicks.js";
import { addSkills, listSkills, removeSkill } from "./skillBank.js";
import {
  createInterview,
  createResumeVersion,
  createSavedSearch,
  createTemplate,
  deleteInterview,
  deleteResumeVersion,
  deleteSavedSearch,
  deleteTemplate,
  getSavedSearch,
  interviewsToIcs,
  listInterviews,
  listResumeVersions,
  listSavedSearches,
  listTemplates,
  markSavedSearchRun,
  startInterviewReminders,
  updateInterview,
  updateTemplate,
} from "./workspace.js";
import { GithubError, recommendGithubProjects } from "./github.js";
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
  authenticate,
  clearSessionCookie,
  createUserByAdmin,
  deleteUserByAdmin,
  disableTwoFactor,
  enableTwoFactor,
  initAuth,
  isSuperadmin,
  listUsers,
  markLogin,
  primaryUsername,
  register,
  sessionUser,
  setSessionCookie,
  setupTwoFactor,
  twoFactorStatus,
  updateUserByAdmin,
  verifyUserTwoFactor,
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
    hasdata: hasHasData(),
    lazee: hasLazeeConnection(),
    time: new Date().toISOString(),
  });
});

app.get(
  "/api/health/report",
  requireSuperadmin,
  ah(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await healthReportStatus());
  }),
);

app.post(
  "/api/health/report/run",
  requireSuperadmin,
  rateLimit("health-report-run", 3, 6 * 60 * 60 * 1000),
  ah(async (_req, res) => {
    const result = await sendHealthReport({ force: true });
    res.json(result);
  }),
);

function lazeePage(title: string, message: string, ok: boolean): string {
  const safe = (value: string) =>
    value.replace(/[&<>"']/g, (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] || char,
    );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(
    title,
  )}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0c0b;color:#f6efe6;font:16px/1.6 system-ui,sans-serif}.card{max-width:540px;margin:24px;padding:36px;border:1px solid #3a3430;border-radius:18px;background:#171412}h1{margin:0 0 12px;font-size:26px}p{margin:0;color:#c9bdb0}a{color:#f0b46a}</style></head><body><div class="card"><h1>${safe(
    title,
  )}</h1><p>${safe(message)}</p>${
    ok
      ? '<p style="margin-top:18px"><a href="/studio/jobs">Return to job search</a></p><script>setTimeout(function(){try{window.close()}catch(e){}},1800)</script>'
      : '<p style="margin-top:18px"><a href="/studio/jobs">Back to job search</a></p>'
  }</div></body></html>`;
}

app.get(
  "/api/lazee/connect",
  requireStudio,
  ah(async (_req, res) => {
    const url = await lazeeConnectUrl();
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, url);
  }),
);

app.get(
  "/api/lazee/callback",
  ah(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      await handleLazeeCallback(req.query as Record<string, unknown>);
      res.type("html").send(
        lazeePage(
          "Lazee connected",
          "Lazee.dev is now linked to your job search. You can close this tab and run a search.",
          true,
        ),
      );
    } catch (error) {
      console.error("[lazee] callback failed:", (error as Error).message);
      res
        .status(400)
        .type("html")
        .send(lazeePage("Lazee connection failed", (error as Error).message, false));
    }
  }),
);

app.get(
  "/api/lazee/status",
  requireStudio,
  ah(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await lazeeStatus());
  }),
);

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
    const user = await authenticate(username, password);
    if (!user) {
      res.status(401).json({ error: "Wrong username or password." });
      return;
    }
    if (user.totpEnabled) {
      const code = String(req.body?.code || "").trim();
      if (!code) {
        res.json({ twoFactorRequired: true });
        return;
      }
      if (!verifyUserTwoFactor(user, code)) {
        res.status(401).json({ error: "Wrong authenticator code." });
        return;
      }
    }
    await markLogin(user);
    setSessionCookie(res, user);
    console.log(`[auth] signed in ${user.username}`);
    res.json({
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        twoFactorEnabled: Boolean(user.totpEnabled),
      },
    });
  }),
);

app.get(
  "/api/auth/2fa/status",
  requireStudio,
  ah(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(twoFactorStatus(sessionUser(req)!.id) || { enabled: false });
  }),
);

app.post(
  "/api/auth/2fa/setup",
  requireStudio,
  rateLimit("auth-2fa-setup", 10, 60 * 60 * 1000),
  ah(async (req, res) => {
    const result = await setupTwoFactor(sessionUser(req)!.id);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  }),
);

app.post(
  "/api/auth/2fa/enable",
  requireStudio,
  rateLimit("auth-2fa-enable", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    const result = await enableTwoFactor(
      sessionUser(req)!.id,
      String(req.body?.code || ""),
    );
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  "/api/auth/2fa/disable",
  requireStudio,
  rateLimit("auth-2fa-disable", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    const result = await disableTwoFactor(
      sessionUser(req)!.id,
      String(req.body?.code || ""),
    );
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  "/api/auth/register",
  rateLimit("auth-register", 8, 60 * 60 * 1000),
  ah(async (req, res) => {
    const username = String(req.body?.username || "").slice(0, 120);
    const password = String(req.body?.password || "").slice(0, 200);
    const created = await register(username, password);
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

app.post(
  "/api/jobs/scan",
  requireStudio,
  rateLimit("jobs-scan", 120, 60 * 60 * 1000),
  upload.single("resume"),
  ah(async (req, res) => {
    let resumeText = "";
    if (req.file) {
      try {
        resumeText = await extractResume(req.file.buffer, req.file.originalname);
      } catch (err) {
        res.status(422).json({ error: (err as Error).message });
        return;
      }
    } else if (
      typeof req.body?.resumeText === "string" &&
      req.body.resumeText.trim().length >= 200
    ) {
      resumeText = req.body.resumeText.replace(/\r\n?/g, "\n").trim().slice(0, 60_000);
    } else {
      res.status(400).json({ error: "Add a resume file or paste at least a few lines." });
      return;
    }

    const scan = await scanResume(resumeText);
    console.log(`[jobs] scanned resume · suggested roles: ${scan.roles.join(" | ") || "none"}`);
    res.json({ scan });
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

    const requestedRoles = String(req.body?.roles || "")
      .split(/[,;/]/)
      .map((role) => role.trim())
      .filter(Boolean);
    if (!requestedRoles.length) {
      res.status(400).json({
        error: "Add at least one target role. Separate multiple roles with commas.",
      });
      return;
    }

    const seniorityRaw = String(req.body?.seniority || "auto");
    const result = await searchJobs(
      resumeText,
      {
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
        includeUnknownExperience:
          String(req.body?.includeUnknownExperience ?? "true") !== "false",
      },
      {
        owner: ownerOf(req),
        includeSeen: String(req.body?.includeSeen ?? "false") === "true",
      },
    );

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
        seenHidden: result.seenHidden,
      },
    });
  }),
);

app.post(
  "/api/jobs/search/stream",
  requireStudio,
  rateLimit("jobs-search", 8, 60 * 60 * 1000),
  upload.single("resume"),
  ah(async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const send = (payload: unknown) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, 15_000);

    try {
      let resumeText = "";
      let filename = "pasted-resume.txt";
      if (req.file) {
        filename = req.file.originalname.slice(0, 120);
        try {
          resumeText = await extractResume(req.file.buffer, req.file.originalname);
        } catch (err) {
          send({ type: "error", error: (err as Error).message });
          res.end();
          return;
        }
      } else if (
        typeof req.body?.resumeText === "string" &&
        req.body.resumeText.trim().length > 200
      ) {
        resumeText = req.body.resumeText.replace(/\r\n?/g, "\n").trim().slice(0, 60_000);
      } else {
        send({ type: "error", error: "Add a resume file or paste at least a few lines." });
        res.end();
        return;
      }

      const requestedRoles = String(req.body?.roles || "")
        .split(/[,;/]/)
        .map((role) => role.trim())
        .filter(Boolean);
      if (!requestedRoles.length) {
        send({
          type: "error",
          error: "Add at least one target role. Separate multiple roles with commas.",
        });
        res.end();
        return;
      }

      const seniorityRaw = String(req.body?.seniority || "auto");
      const result = await searchJobs(
        resumeText,
        {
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
          includeUnknownExperience:
            String(req.body?.includeUnknownExperience ?? "true") !== "false",
        },
        {
          owner: ownerOf(req),
          includeSeen: String(req.body?.includeSeen ?? "false") === "true",
          onSource: (source) => send({ type: "source", source }),
        },
      );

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
      send({
        type: "result",
        result: {
          runId: id,
          createdAt: run.createdAt,
          profile: result.profile,
          preferences: result.preferences,
          jobs: result.jobs,
          sources: result.sources,
          scanned: result.scanned,
          durationMs: result.durationMs,
          seenHidden: result.seenHidden,
          },
      });
      res.end();
    } catch (error) {
      send({ type: "error", error: (error as Error).message });
      res.end();
    } finally {
      clearInterval(heartbeat);
    }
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
        latestProjectDescription: String(req.body?.latestProjectDescription || "")
          .trim()
          .slice(0, 400),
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

app.get(
  "/api/applications/export.csv",
  requireStudio,
  ah(async (req, res) => {
    const apps = await listApplications(ownerOf(req));
    const cell = (value: unknown) => {
      const text = String(value ?? "")
        .replace(/\r?\n/g, " ")
        .replace(/"/g, '""');
      const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safe}"`;
    };
    const headers = [
      "id",
      "status",
      "title",
      "company",
      "location",
      "source",
      "match",
      "url",
      "appliedAt",
      "createdAt",
      "updatedAt",
      "coverLetter",
    ];
    const rows = apps.map((app) =>
      [
        app.id,
        app.status,
        app.job.title,
        app.job.company,
        app.job.location,
        app.job.source,
        app.match,
        app.job.url,
        app.appliedAt,
        app.createdAt,
        app.updatedAt,
        app.coverLetter,
      ]
        .map(cell)
        .join(","),
    );
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="portfolio-applications-${stamp}.csv"`,
    );
    res.send(`\uFEFF${[headers.map(cell).join(","), ...rows].join("\r\n")}\r\n`);
  }),
);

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

/* ------------------------ outreach + analytics --------------------- */

app.post(
  "/api/applications/:id/outreach",
  requireStudio,
  rateLimit("outreach", 10, 60 * 60 * 1000),
  ah(async (req, res) => {
    const owner = ownerOf(req);
    const application = await getApplication(String(req.params.id), owner);
    if (!application) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    if (!hasMailTransport()) {
      res.status(400).json({
        error:
          "Email is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS (or RESEND_API_KEY).",
      });
      return;
    }

    const to = String(req.body?.to || "").trim().slice(0, 200);
    const subject = String(req.body?.subject || "").trim().slice(0, 200);
    const body = String(req.body?.body || "").trim().slice(0, 8_000);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      res.status(400).json({ error: "Add a valid recruiter email address." });
      return;
    }
    if (subject.length < 3) {
      res.status(400).json({ error: "Add an email subject." });
      return;
    }
    if (body.length < 20) {
      res.status(400).json({ error: "Write at least a couple of lines before sending." });
      return;
    }

    const token = nanoid(24);
    const pixel = `<img src="${PUBLIC_URL}/api/outreach/open/${token}.gif" width="1" height="1" alt="" style="display:none" />`;
    const outcome = await sendMail({
      to,
      subject,
      text: body,
      html: `${textToHtml(body)}${pixel}`,
    });
    const entry = {
      id: nanoid(12),
      token,
      to,
      from: process.env.MAIL_FROM || process.env.SMTP_USER || "",
      subject,
      body: body.slice(0, 4_000),
      channel: outcome.channel,
      status: outcome.status,
      openCount: 0,
      ...(outcome.error ? { error: outcome.error } : {}),
      sentAt: new Date().toISOString(),
    };
    const updated = await updateApplication(
      application.id,
      { outreach: [...(application.outreach || []), entry] },
      owner,
    );
    if (outcome.status !== "sent") {
      console.warn(`[outreach] failed for ${application.id}: ${outcome.error}`);
    } else {
      console.log(`[outreach] sent ${application.id} via ${outcome.channel}`);
    }
    res.json({ outreach: entry, application: updated });
  }),
);

app.get("/api/track/apply/:token", async (req, res) => {
  const link = await recordClick(String(req.params.token || ""));
  if (!link) {
    res.status(404).type("text/plain").send("This apply link has expired.");
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.redirect(302, link.url);
});

// 1x1 transparent GIF used as an open-tracking pixel.
const TRACKING_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

app.get("/api/outreach/open/:file", async (req, res) => {
  const token = String(req.params.file || "").replace(/\.gif$/i, "");
  if (token) {
    try {
      await markOutreachOpened(token);
    } catch (err) {
      console.warn("[outreach] could not record open:", (err as Error).message);
    }
  }
  res.setHeader("Content-Type", "image/gif");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Content-Length", String(TRACKING_GIF.length));
  res.end(TRACKING_GIF);
});

app.post("/api/outreach/reply", async (req, res) => {
  const secret = process.env.OUTREACH_WEBHOOK_SECRET || "";
  if (!secret) {
    res.status(503).json({ error: "Reply webhook is not configured." });
    return;
  }
  const provided = Buffer.from(String(req.header("x-webhook-secret") || ""));
  const expected = Buffer.from(secret);
  if (
    provided.length !== expected.length ||
    !crypto.timingSafeEqual(provided, expected)
  ) {
    res.status(401).json({ error: "Invalid webhook secret." });
    return;
  }
  const token = String(req.body?.token || "").trim();
  if (!token) {
    res.status(400).json({ error: "Missing outreach token." });
    return;
  }
  const marked = await markOutreachReplied(token);
  res.json({ ok: marked });
});

app.post(
  "/api/applications/:id/outreach/:outreachId/reply",
  requireStudio,
  ah(async (req, res) => {
    const owner = ownerOf(req);
    const application = await getApplication(String(req.params.id), owner);
    if (!application) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    const entry = (application.outreach || []).find(
      (item) => item.id === String(req.params.outreachId),
    );
    if (!entry?.token) {
      res.status(404).json({ error: "Outreach email not found." });
      return;
    }
    await markOutreachReplied(entry.token);
    res.json({ application: await getApplication(application.id, owner) });
  }),
);

app.post(
  "/api/github/projects",
  requireStudio,
  rateLimit("github-projects", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    try {
      const data = await recommendGithubProjects(
        String(req.body?.profile || ""),
        String(req.body?.jobDescription || ""),
        String(req.body?.targetRole || ""),
      );
      res.json(data);
    } catch (err) {
      if (err instanceof GithubError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(502).json({
        error: `GitHub request failed: ${(err as Error).message}`,
      });
    }
  }),
);

app.get(
  "/api/skills",
  requireStudio,
  ah(async (req, res) => {
    res.json({ skills: await listSkills(ownerOf(req)) });
  }),
);

app.post(
  "/api/skills",
  requireStudio,
  ah(async (req, res) => {
    const raw = req.body?.skill ?? req.body?.skills;
    const skills = (Array.isArray(raw) ? raw : [raw])
      .map((value) => String(value || ""))
      .filter(Boolean)
      .slice(0, 20);
    if (!skills.length) {
      res.status(400).json({ error: "Add at least one skill." });
      return;
    }
    res.json({ skills: await addSkills(ownerOf(req), skills) });
  }),
);

app.delete(
  "/api/skills",
  requireStudio,
  ah(async (req, res) => {
    const skill = String(req.body?.skill ?? req.query.skill ?? "");
    if (!skill.trim()) {
      res.status(400).json({ error: "Missing skill." });
      return;
    }
    res.json({ skills: await removeSkill(ownerOf(req), skill) });
  }),
);

app.delete(
  "/api/seen",
  requireStudio,
  ah(async (req, res) => {
    const removed = await clearSeenJobs(ownerOf(req));
    res.json({ ok: true, removed });
  }),
);

app.get(
  "/api/preferences",
  requireStudio,
  ah(async (req, res) => {
    res.json({ preferences: await getPreferences(ownerOf(req)) });
  }),
);

app.put(
  "/api/preferences",
  requireStudio,
  ah(async (req, res) => {
    const preferences = await savePreferences(ownerOf(req), {
      dailyTarget:
        req.body?.dailyTarget === undefined ? undefined : Number(req.body.dailyTarget),
    });
    res.json({ preferences });
  }),
);

app.get(
  "/api/analytics",
  requireStudio,
  ah(async (req, res) => {
    const owner = ownerOf(req);
    const [applications, runs, preferences, excel] = await Promise.all([
      listApplications(owner),
      listRuns(owner),
      getPreferences(owner),
      getClickStats(owner),
    ]);

    const countStatus = (status: string) =>
      applications.filter((app) => app.status === status).length;
    const appliedOrBeyond = applications.filter(
      (app) =>
        Boolean(app.appliedAt) ||
        ["applied", "interview", "rejected", "offer"].includes(app.status),
    );
    const interviews = applications.filter((app) =>
      ["interview", "offer"].includes(app.status),
    );
    const offers = applications.filter((app) => app.status === "offer");
    const outreach = applications.flatMap((app) => app.outreach || []);

    const dayKey = (iso?: string | null) => (iso ? iso.slice(0, 10) : "");
    const today = new Date();
    const activity = Array.from({ length: 14 }, (_, index) => {
      const day = new Date(
        Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate() - 13 + index,
        ),
      );
      return { date: day.toISOString().slice(0, 10), prepared: 0, applied: 0 };
    });
    const byDay = new Map(activity.map((day) => [day.date, day]));
    for (const app of applications) {
      const prepared = byDay.get(dayKey(app.createdAt));
      if (prepared) prepared.prepared += 1;
      if (app.appliedAt) {
        const applied = byDay.get(dayKey(app.appliedAt));
        if (applied) applied.applied += 1;
      }
    }

    const sourceMap = new Map<
      string,
      {
        source: string;
        label: string;
        count: number;
        interviews: number;
        totalMatch: number;
        avgMatch: number;
      }
    >();
    for (const app of applications) {
      const source = app.job.source || "other";
      const entry = sourceMap.get(source) || {
        source,
        label: app.job.sourceLabel || source,
        count: 0,
        interviews: 0,
        totalMatch: 0,
        avgMatch: 0,
      };
      entry.count += 1;
      entry.totalMatch += app.match;
      if (["interview", "offer"].includes(app.status)) entry.interviews += 1;
      sourceMap.set(source, entry);
    }
    const sources = [...sourceMap.values()]
      .map((entry) => ({
        ...entry,
        avgMatch: entry.count ? Math.round(entry.totalMatch / entry.count) : 0,
        totalMatch: undefined,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const companyMap = new Map<string, number>();
    for (const app of applications) {
      const company = app.job.company || "Unknown";
      companyMap.set(company, (companyMap.get(company) || 0) + 1);
    }
    const companies = [...companyMap.entries()]
      .map(([company, count]) => ({ company, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const appliedCount = appliedOrBeyond.length;
    res.json({
      analytics: {
        totals: {
          applications: applications.length,
          prepared: countStatus("prepared"),
          applied: countStatus("applied"),
          interview: countStatus("interview"),
          offer: countStatus("offer"),
          rejected: countStatus("rejected"),
          interviews: interviews.length,
          offers: offers.length,
        },
        rates: {
          interview: appliedCount
            ? Math.round((interviews.length / appliedCount) * 100)
            : 0,
          offer: appliedCount ? Math.round((offers.length / appliedCount) * 100) : 0,
          avgMatch: applications.length
            ? Math.round(
                applications.reduce((total, app) => total + app.match, 0) /
                  applications.length,
              )
            : 0,
        },
        activity,
        sources,
        companies,
        outreach: {
          total: outreach.length,
          sent: outreach.filter((item) => item.status === "sent").length,
          failed: outreach.filter((item) => item.status === "failed").length,
          opened: outreach.filter((item) => Boolean(item.openedAt)).length,
          replied: outreach.filter((item) => Boolean(item.repliedAt)).length,
          openRate: outreach.filter((item) => item.status === "sent").length
            ? Math.round(
                (outreach.filter((item) => Boolean(item.openedAt)).length /
                  outreach.filter((item) => item.status === "sent").length) *
                  100,
              )
            : 0,
          replyRate: outreach.filter((item) => item.status === "sent").length
            ? Math.round(
                (outreach.filter((item) => Boolean(item.repliedAt)).length /
                  outreach.filter((item) => item.status === "sent").length) *
                  100,
              )
            : 0,
        },
        excel,
        goal: (() => {
          const target = preferences.dailyTarget;
          const appliedByDay = new Map<string, number>();
          for (const app of applications) {
            if (!app.appliedAt) continue;
            const key = app.appliedAt.slice(0, 10);
            appliedByDay.set(key, (appliedByDay.get(key) || 0) + 1);
          }
          const dayCount = (date: Date) =>
            appliedByDay.get(date.toISOString().slice(0, 10)) || 0;
          const today = new Date();
          const todayDate = new Date(
            Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
          );
          const todayApplied = dayCount(todayDate);

          const cursor = new Date(todayDate);
          if (dayCount(cursor) < target) cursor.setUTCDate(cursor.getUTCDate() - 1);
          let streak = 0;
          while (dayCount(cursor) >= target && streak < 60) {
            streak += 1;
            cursor.setUTCDate(cursor.getUTCDate() - 1);
          }

          let bestStreak = 0;
          let run = 0;
          const start = new Date(todayDate);
          start.setUTCDate(start.getUTCDate() - 29);
          for (
            const day = new Date(start);
            day <= todayDate;
            day.setUTCDate(day.getUTCDate() + 1)
          ) {
            if (dayCount(day) >= target) {
              run += 1;
              bestStreak = Math.max(bestStreak, run);
            } else {
              run = 0;
            }
          }

          return {
            target,
            todayApplied,
            progress: Math.min(100, Math.round((todayApplied / target) * 100)),
            metToday: todayApplied >= target,
            streak,
            bestStreak: Math.max(bestStreak, streak),
          };
        })(),
        searches: {
          runs: runs.length,
          scanned: runs.reduce((total, run) => total + (run.scanned || 0), 0),
          matched: runs.reduce((total, run) => total + (run.jobs?.length || 0), 0),
        },
      },
    });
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

/* ------------------------------ HasData ----------------------------- */

function queryText(value: unknown, max = 300): string | undefined {
  const text =
    typeof value === "string"
      ? value.trim()
      : Array.isArray(value)
        ? String(value[0] ?? "").trim()
        : "";
  return text ? text.slice(0, max) : undefined;
}

function queryInt(value: unknown): number | undefined {
  const text = queryText(value, 20);
  if (!text) return undefined;
  const num = Number(text);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : undefined;
}

function sendHasDataError(res: express.Response, err: unknown): void {
  if (err instanceof HasDataError) {
    const status = err.status === 400 || err.status === 503 ? err.status : 502;
    res.status(status).json({ error: err.message });
    return;
  }
  res.status(502).json({ error: "HasData request failed." });
}

function hasdataRoute(
  handler: (req: express.Request, res: express.Response) => Promise<void>,
) {
  return ah(async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      sendHasDataError(res, err);
    }
  });
}

// Shared budget: every HasData call spends credits, so cap them together.
const hasdataLimit = rateLimit("hasdata", 30, 60 * 60 * 1000);

app.get("/api/hasdata/status", requireStudio, (_req, res) => {
  res.json({ configured: hasHasData() });
});

app.post(
  "/api/hasdata/scrape",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const url = queryText(req.body?.url, 2_000);
    if (!url || !/^https?:\/\//i.test(url)) {
      res.status(400).json({ error: "Give a public http(s) URL to scrape." });
      return;
    }

    let extractRules: Record<string, string> | undefined;
    const rawRules = req.body?.extractRules;
    if (rawRules && typeof rawRules === "object" && !Array.isArray(rawRules)) {
      const rules: Record<string, string> = {};
      for (const [name, selector] of Object.entries(rawRules).slice(0, 50)) {
        if (typeof selector !== "string" || !selector.trim()) continue;
        rules[name.slice(0, 80)] = selector.trim().slice(0, 500);
      }
      if (Object.keys(rules).length) extractRules = rules;
    }

    const outputFormat = Array.isArray(req.body?.outputFormat)
      ? (req.body.outputFormat as unknown[])
          .map((value) => String(value))
          .filter((value) => ["html", "text", "markdown"].includes(value))
          .slice(0, 3)
      : undefined;

    const waitFor = req.body?.waitFor;
    const result = await scrapeWeb({
      url,
      ...(outputFormat?.length ? { outputFormat } : {}),
      ...(extractRules ? { extractRules } : {}),
      ...(typeof req.body?.screenshot === "boolean" ? { screenshot: req.body.screenshot } : {}),
      ...(typeof waitFor === "number" || typeof waitFor === "string" ? { waitFor } : {}),
    });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/serp",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const q = queryText(req.query.q);
    if (!q) {
      res.status(400).json({ error: "Add a search query (?q=...)." });
      return;
    }
    const gl = queryText(req.query.gl, 8);
    const hl = queryText(req.query.hl, 8);
    const domain = queryText(req.query.domain, 120);
    const device = queryText(req.query.device, 20);
    const tbs = queryText(req.query.tbs, 60);
    const start = queryInt(req.query.start);
    const num = queryInt(req.query.num);
    const result = await googleSerp({
      q,
      ...(gl ? { gl } : {}),
      ...(hl ? { hl } : {}),
      ...(domain ? { domain } : {}),
      ...(device ? { device } : {}),
      ...(tbs ? { tbs } : {}),
      ...(start !== undefined ? { start } : {}),
      ...(num !== undefined ? { num } : {}),
    });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/maps",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const q = queryText(req.query.q);
    if (!q) {
      res.status(400).json({ error: "Add a search query (?q=...)." });
      return;
    }
    const ll = queryText(req.query.ll, 80);
    const result = await googleMapsSearch({ q, ...(ll ? { ll } : {}) });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/amazon/search",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const q = queryText(req.query.q);
    if (!q) {
      res.status(400).json({ error: "Add a search query (?q=...)." });
      return;
    }
    const domain = queryText(req.query.domain, 120);
    const page = queryInt(req.query.page);
    const result = await amazonSearch({
      q,
      ...(domain ? { domain } : {}),
      ...(page !== undefined ? { page } : {}),
    });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/amazon/product",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const asin = queryText(req.query.asin, 20);
    if (!asin || !/^[a-z0-9]{6,20}$/i.test(asin)) {
      res.status(400).json({ error: "Add a valid Amazon ASIN (?asin=...)." });
      return;
    }
    const otherSellers = req.query.otherSellers === "true";
    const result = await amazonProduct({
      asin,
      ...(otherSellers ? { otherSellers } : {}),
    });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/zillow/listing",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const keyword = queryText(req.query.keyword);
    if (!keyword) {
      res.status(400).json({ error: "Add a location (?keyword=...)." });
      return;
    }
    const type = queryText(req.query.type, 20);
    const result = await zillowListing({ keyword, ...(type ? { type } : {}) });
    res.json({ result });
  }),
);

app.get(
  "/api/hasdata/zillow/property",
  requireStudio,
  hasdataLimit,
  hasdataRoute(async (req, res) => {
    const url = queryText(req.query.url, 2_000);
    if (!url || !/^https?:\/\//i.test(url)) {
      res.status(400).json({ error: "Add a public http(s) Zillow property URL." });
      return;
    }
    const result = await zillowProperty({ url });
    res.json({ result });
  }),
);

app.post(
  "/api/resume/pdf",
  requireStudio,
  rateLimit("resume-pdf", 20, 60 * 60 * 1000),
  ah(async (req, res) => {
    const parsed = tailoredResumeSchema.parse(req.body?.resume);
    const resume = { ...parsed, plainText: "" };
    const buffer = await generateResumePdf(resume, req.body?.fit || undefined);
    const name =
      String(resume.header.name || "resume")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "resume";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${name}-resume.pdf"`,
    );
    res.setHeader("Content-Length", String(buffer.length));
    res.send(buffer);
  }),
);

/* ------------------------------- workspace -------------------------- */

function readPreferences(body: any): JobPreferences {
  const seniorityRaw = String(body?.seniority || "auto");
  return {
    roles: String(body?.roles || "").slice(0, 200),
    location: String(body?.location || "").slice(0, 120),
    remoteOnly: String(body?.remoteOnly ?? "false") === "true",
    includeWorldwide: String(body?.includeWorldwide ?? "true") !== "false",
    seniority: (["auto", "junior", "mid", "senior", "lead"] as const).includes(
      seniorityRaw as any,
    )
      ? (seniorityRaw as any)
      : "auto",
    keywords: String(body?.keywords || "").slice(0, 300),
    internshipsOnly: String(body?.internshipsOnly ?? "false") === "true",
  };
}

app.get(
  "/api/interviews",
  requireStudio,
  ah(async (req, res) => {
    res.json({ interviews: await listInterviews(ownerOf(req)) });
  }),
);

app.get(
  "/api/interviews/calendar.ics",
  requireStudio,
  ah(async (req, res) => {
    const interviews = await listInterviews(ownerOf(req));
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="interviews.ics"');
    res.send(interviewsToIcs(interviews));
  }),
);

app.post(
  "/api/interviews",
  requireStudio,
  ah(async (req, res) => {
    try {
      const interview = await createInterview(ownerOf(req), req.body || {});
      res.json({ interview });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  }),
);

app.patch(
  "/api/interviews/:id",
  requireStudio,
  ah(async (req, res) => {
    const interview = await updateInterview(
      String(req.params.id),
      ownerOf(req),
      req.body || {},
    );
    if (!interview) {
      res.status(404).json({ error: "Interview not found." });
      return;
    }
    res.json({ interview });
  }),
);

app.delete(
  "/api/interviews/:id",
  requireStudio,
  ah(async (req, res) => {
    const removed = await deleteInterview(String(req.params.id), ownerOf(req));
    if (!removed) {
      res.status(404).json({ error: "Interview not found." });
      return;
    }
    res.json({ ok: true });
  }),
);

app.get(
  "/api/resume-versions",
  requireStudio,
  ah(async (req, res) => {
    res.json({ versions: await listResumeVersions(ownerOf(req)) });
  }),
);

app.post(
  "/api/resume-versions",
  requireStudio,
  ah(async (req, res) => {
    const parsed = tailoredResumeSchema.parse(req.body?.resume);
    const resume = {
      ...parsed,
      plainText: String(req.body?.resume?.plainText || "").slice(0, 30_000),
    };
    const version = await createResumeVersion(
      ownerOf(req),
      String(req.body?.name || ""),
      resume,
    );
    res.json({ version });
  }),
);

app.delete(
  "/api/resume-versions/:id",
  requireStudio,
  ah(async (req, res) => {
    const removed = await deleteResumeVersion(ownerOf(req), String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: "Resume version not found." });
      return;
    }
    res.json({ ok: true });
  }),
);

app.get(
  "/api/saved-searches",
  requireStudio,
  ah(async (req, res) => {
    const searches = await listSavedSearches(ownerOf(req));
    res.json({
      searches: searches.map(({ resumeText: _resumeText, ...rest }) => rest),
    });
  }),
);

app.post(
  "/api/saved-searches",
  requireStudio,
  upload.single("resume"),
  ah(async (req, res) => {
    let resumeText = "";
    if (req.file) {
      resumeText = await extractResume(req.file.buffer, req.file.originalname);
    } else if (
      typeof req.body?.resumeText === "string" &&
      req.body.resumeText.trim().length > 200
    ) {
      resumeText = req.body.resumeText.replace(/\r\n?/g, "\n").trim();
    }
    if (resumeText.length < 200) {
      res.status(400).json({
        error: "Add the resume text or upload a resume to save this search.",
      });
      return;
    }
    const preferences = readPreferences(req.body);
    if (
      !preferences.roles
        .split(/[,;/]/)
        .map((role) => role.trim())
        .filter(Boolean).length
    ) {
      res.status(400).json({
        error: "Add at least one target role to save this search.",
      });
      return;
    }
    const search = await createSavedSearch(
      ownerOf(req),
      String(req.body?.name || ""),
      preferences,
      resumeText.slice(0, 60_000),
    );
    const { resumeText: _resumeText, ...summary } = search;
    res.json({ search: summary });
  }),
);

app.delete(
  "/api/saved-searches/:id",
  requireStudio,
  ah(async (req, res) => {
    const removed = await deleteSavedSearch(ownerOf(req), String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: "Saved search not found." });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  "/api/saved-searches/:id/run",
  requireStudio,
  rateLimit("saved-search-run", 30, 60 * 60 * 1000),
  ah(async (req, res) => {
    const owner = ownerOf(req);
    const search = await getSavedSearch(owner, String(req.params.id));
    if (!search?.resumeText) {
      res.status(404).json({ error: "Saved search not found." });
      return;
    }
    if (
      !String(search.preferences.roles || "")
        .split(/[,;/]/)
        .map((role) => role.trim())
        .filter(Boolean).length
    ) {
      res.status(400).json({
        error: "Add a target role to this search before running it.",
      });
      return;
    }
    const result = await searchJobs(search.resumeText, search.preferences, {
      owner,
      includeSeen: req.body?.includeSeen !== false,
    });
    const id = nanoid(16);
    const run = {
      ...result.run,
      id,
      owner,
      createdAt: new Date().toISOString(),
    };
    await saveRun(run);
    await markSavedSearchRun(owner, search.id);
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
        seenHidden: result.seenHidden,
      },
    });
  }),
);

app.get(
  "/api/email-templates",
  requireStudio,
  ah(async (req, res) => {
    res.json({ templates: await listTemplates(ownerOf(req)) });
  }),
);

app.post(
  "/api/email-templates",
  requireStudio,
  ah(async (req, res) => {
    res.json({ template: await createTemplate(ownerOf(req), req.body || {}) });
  }),
);

app.patch(
  "/api/email-templates/:id",
  requireStudio,
  ah(async (req, res) => {
    const template = await updateTemplate(
      ownerOf(req),
      String(req.params.id),
      req.body || {},
    );
    if (!template) {
      res.status(404).json({ error: "Template not found." });
      return;
    }
    res.json({ template });
  }),
);

app.delete(
  "/api/email-templates/:id",
  requireStudio,
  ah(async (req, res) => {
    const removed = await deleteTemplate(ownerOf(req), String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: "Template not found." });
      return;
    }
    res.json({ ok: true });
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
  startInterviewReminders();
  startHealthReportScheduler();
}

start().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
