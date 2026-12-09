import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { promisify } from "node:util";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { chatModel, detectDomain, hasLlm, heuristicProfile } from "./rag.js";
import { googleSerp } from "./hasdata.js";
import { callLazeeTool, hasLazeeConnection } from "./lazee.js";
import { loadSeenKeys, markJobsSeen, seenKey } from "./seenJobs.js";
import { listSkills } from "./skillBank.js";
import { DOMAIN_LABELS, DOMAIN_STATEMENTS } from "../src/shared/profile.js";
import type { Domain } from "../src/shared/profile.js";
import type {
  Job,
  JobPreferences,
  JobProfile,
  JobRun,
  JobSearchResult,
  JobSourceName,
  JobSourceStatus,
  MatchedJob,
  ResumeRoleScan,
} from "../src/shared/jobs.js";

const execFileAsync = promisify(execFile);
const NAUKRI_DIR = path.resolve(process.env.NAUKRI_DIR || "mcp/naukri");
const NAUKRI_SCRIPT = path.join(NAUKRI_DIR, "scraper.py");
const NAUKRI_PYTHON = path.join(NAUKRI_DIR, ".venv", "bin", "python");

const PUBLIC_URL = (
  process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3002}`
).replace(/\/$/, "");
const UA = `PortfolioJobs/1.0 (+${PUBLIC_URL})`;

type Provider = {
  source: JobSourceName;
  label: string;
  sourceUrl: string;
  fetch: (profile: JobProfile, prefs: JobPreferences) => Promise<Job[]>;
};

const cache = new Map<string, { expires: number; data: unknown }>();
const MAX_AGE_DAYS = Math.min(90, Math.max(1, Number(process.env.JOB_MAX_AGE_DAYS || 21)));
const JSEARCH_DATE_POSTED = ["all", "today", "3days", "week", "month"].includes(
  process.env.JSEARCH_DATE_POSTED || "",
)
  ? (process.env.JSEARCH_DATE_POSTED as string)
  : "month";

async function getJson(url: string): Promise<any> {
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.data;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(14_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const data = await res.json();
  cache.set(url, { expires: Date.now() + 10 * 60 * 1000, data });
  return data;
}

function errorDetail(parsed: any, raw: string): string {
  const candidate = parsed?.error ?? parsed?.message ?? parsed?.detail ?? raw;
  if (typeof candidate === "string") return candidate;
  if (candidate && typeof candidate === "object") {
    const nested =
      candidate.message || candidate.title || candidate.description || candidate.code;
    return nested ? String(nested) : JSON.stringify(candidate);
  }
  return String(candidate ?? raw);
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeout = 22_000,
): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    let detail = "";
    try {
      const raw = await res.text();
      const parsed = JSON.parse(raw);
      detail = errorDetail(parsed, raw).slice(0, 200);
    } catch {
      /* ignore */
    }
    throw new Error(`${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return res.json();
}

async function getText(url: string): Promise<string> {
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return hit.data as string;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(14_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const text = await res.text();
  cache.set(url, { expires: Date.now() + 10 * 60 * 1000, data: text });
  return text;
}

function stripHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&hellip;/gi, "…")
    .replace(/\s+/g, " ")
    .trim();
}

function normalize(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9+#./\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasTerm(text: string, term: string): boolean {
  const needle = normalize(term);
  if (!needle) return false;
  if (needle.length <= 3) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text);
  }
  return text.includes(needle);
}

function dateIso(value: unknown): string | null {
  if (!value) return null;
  const date = typeof value === "number" ? new Date(value > 1e12 ? value : value * 1000) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function jobId(url: string): string {
  return crypto.createHash("sha1").update(url).digest("hex").slice(0, 14);
}

function daysAgo(iso: string | null): number | null {
  if (!iso) return null;
  const diff = Date.now() - new Date(iso).getTime();
  return Math.floor(diff / 86_400_000);
}

function salary(min?: number, max?: number, currency?: string, period?: string): string {
  if (!min && !max) return "";
  const money = (n: number) =>
    `${currency && currency.length <= 3 ? `${currency} ` : ""}${Math.round(n).toLocaleString("en-US")}`;
  const suffix = period ? ` / ${period}` : "";
  if (min && max && min !== max) return `${money(min)} – ${money(max)}${suffix}`;
  return `${money((min || max) as number)}${suffix}`;
}

function experienceLabel(min?: number | null, max?: number | null): string | undefined {
  if (min == null && max == null) return undefined;
  if (min != null && max != null && max !== min) return `${min}-${max} Yrs`;
  if (min != null) return `${min}+ Yrs`;
  return `Up to ${max} Yrs`;
}

/* ------------------------------------------------------------------ */
/*  Sources                                                           */
/* ------------------------------------------------------------------ */

async function fetchRemotive(): Promise<Job[]> {
  const data = await getJson("https://remotive.com/api/remote-jobs?limit=100");
  return (data.jobs || []).map((j: any) => ({
    id: jobId(j.url),
    title: j.title || "",
    company: j.company_name || "",
    location: locationLabel(j.candidate_required_location),
    remote: true,
    salary: j.salary || "",
    description: stripHtml(String(j.description || "")).slice(0, 6000),
    url: j.url,
    source: "remotive" as const,
    sourceLabel: "Remotive",
    sourceUrl: "https://remotive.com",
    postedAt: dateIso(j.publication_date),
    tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : [],
    locationRestrictions: [j.candidate_required_location || ""],
  })).filter((j: Job) => j.title && j.url);
}

async function fetchArbeitnow(): Promise<Job[]> {
  const data = await getJson("https://www.arbeitnow.com/api/job-board-api");
  return (data.data || []).map((j: any) => ({
    id: jobId(j.url),
    title: j.title || "",
    company: j.company_name || "",
    location: locationLabel(j.location),
    remote: Boolean(j.remote),
    salary: "",
    description: stripHtml(String(j.description || "")).slice(0, 6000),
    url: j.url,
    source: "arbeitnow" as const,
    sourceLabel: "Arbeitnow",
    sourceUrl: "https://www.arbeitnow.com",
    postedAt: dateIso(j.created_at),
    tags: [...(j.tags || []), ...(j.job_types || [])].slice(0, 8),
    locationRestrictions: [j.location || ""],
  })).filter((j: Job) => j.title && j.url);
}

function locationLabel(value: unknown): string {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text || "Location not specified";
}

function shortLocation(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > 90 ? `${clean.slice(0, 87)}…` : clean;
}

async function fetchHimalayas(): Promise<Job[]> {
  const pages = await Promise.allSettled(
    [0, 50, 100].map((offset) =>
      getJson(`https://himalayas.app/jobs/api?limit=50&offset=${offset}`),
    ),
  );
  const jobs: Job[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") continue;
    for (const j of page.value.jobs || []) {
      const url = j.applicationLink || (j.guid ? `https://himalayas.app${j.guid}` : "");
      if (!url) continue;
      jobs.push({
        id: jobId(url),
        title: j.title || "",
        company: j.companyName || "",
        location: locationLabel(
          shortLocation(
            (j.locationRestrictions || []).slice(0, 3).join(", ") +
              ((j.locationRestrictions || []).length > 3
                ? ` +${(j.locationRestrictions || []).length - 3}`
                : ""),
          ),
        ),
        remote: true,
        salary: salary(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
        description: stripHtml(String(j.description || "")).slice(0, 6000),
        url,
        source: "himalayas" as const,
        sourceLabel: "Himalayas",
        sourceUrl: "https://himalayas.app",
        postedAt: dateIso(j.pubDate),
        tags: [...(j.categories || []), ...(j.parentCategories || [])].slice(0, 8),
        locationRestrictions: j.locationRestrictions || [],
      });
    }
  }
  return jobs.filter((j) => j.title && j.url);
}

async function fetchRemoteOk(): Promise<Job[]> {
  const data = await getJson("https://remoteok.com/api");
  return (Array.isArray(data) ? data : [])
    .filter((j: any) => j && j.position && j.company)
    .map((j: any) => ({
      id: jobId(j.url),
      title: j.position || "",
      company: j.company || "",
      location: locationLabel(j.location),
      remote: true,
      salary: j.salary_min || j.salary_max
        ? `${Number(j.salary_min || j.salary_max).toLocaleString("en-US")}${j.salary_max && j.salary_min ? ` – ${Number(j.salary_max).toLocaleString("en-US")}` : ""} / year`
        : "",
      description: stripHtml(String(j.description || "")).slice(0, 6000),
      url: j.url,
      source: "remoteok" as const,
      sourceLabel: "Remote OK",
      sourceUrl: "https://remoteok.com",
      postedAt: dateIso(j.date),
      tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : [],
      locationRestrictions: [j.location || ""],
    }));
}

async function fetchJobicy(profile: JobProfile): Promise<Job[]> {
  const industry =
    profile.focus === "design" ? "design" : profile.focus === "product" ? "product" : "engineering";
  const data = await getJson(`https://jobicy.com/api/jobs?count=50&industry=${industry}`);
  return (data.jobs || []).map((j: any) => ({
    id: jobId(j.url),
    title: j.jobTitle || "",
    company: j.companyName || "",
    location: locationLabel(j.jobGeo),
    remote: true,
    salary: j.salaryMin || j.salaryMax
      ? salary(j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod)
      : "",
    description: stripHtml(String(j.jobDescription || j.jobExcerpt || "")).slice(0, 6000),
    url: j.url,
    source: "jobicy" as const,
    sourceLabel: "Jobicy",
    sourceUrl: "https://jobicy.com",
    postedAt: dateIso(j.pubDate),
    tags: [
      ...(Array.isArray(j.jobIndustry) ? j.jobIndustry : j.jobIndustry ? [j.jobIndustry] : []),
      ...(j.jobLevel ? [j.jobLevel] : []),
    ].slice(0, 8),
    locationRestrictions: [j.jobGeo || ""],
  })).filter((j: Job) => j.title && j.url);
}

function rssTag(item: string, tag: string): string {
  const match = item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  if (!match) return "";
  return stripHtml(match[1].replace(/^<!\\[CDATA\\[/, "").replace(/\\]\\]>$/, "").trim());
}

function wwrCategories(profile: JobProfile): string[] {
  switch (profile.focus) {
    case "design":
      return ["remote-design-jobs", "remote-product-jobs"];
    case "product":
      return ["remote-product-jobs", "remote-management-and-finance-jobs"];
    case "frontend":
      return ["remote-front-end-programming-jobs", "remote-full-stack-programming-jobs", "remote-programming-jobs"];
    case "mobile":
      return ["remote-programming-jobs", "remote-full-stack-programming-jobs"];
    default:
      return ["remote-devops-sysadmin-jobs", "remote-programming-jobs", "remote-back-end-programming-jobs"];
  }
}

async function fetchWwr(profile: JobProfile): Promise<Job[]> {
  const categories = wwrCategories(profile);
  const feeds = await Promise.allSettled(
    categories.map((c) => getText(`https://weworkremotely.com/categories/${c}.rss`)),
  );
  const jobs: Job[] = [];
  feeds.forEach((feed, index) => {
    if (feed.status !== "fulfilled") return;
    const items = feed.value.match(/<item>([\s\S]*?)<\/item>/gi) || [];
    for (const raw of items.slice(0, 30)) {
      const titleRaw = rssTag(raw, "title");
      const link = rssTag(raw, "link");
      if (!titleRaw || !link) continue;
      const parts = titleRaw.split(":");
      const company = parts.length > 1 ? parts.shift()!.trim() : "";
      const title = parts.join(":").trim() || titleRaw;
      jobs.push({
        id: jobId(link),
        title,
        company,
        location: locationLabel(rssTag(raw, "region")),
        remote: true,
        salary: "",
        description: rssTag(raw, "description").slice(0, 6000),
        url: link,
        source: "weworkremotely" as const,
        sourceLabel: "We Work Remotely",
        sourceUrl: "https://weworkremotely.com",
        postedAt: dateIso(rssTag(raw, "pubDate")),
        tags: [categories[index].replace(/^remote-|\.rss$/g, "").replace(/-/g, " ")],
        locationRestrictions: [rssTag(raw, "region") || ""],
      });
    }
  });
  return jobs;
}

async function fetchWorkingNomads(): Promise<Job[]> {
  const data = await getJson("https://www.workingnomads.com/api/exposed_jobs/");
  return (Array.isArray(data) ? data : []).map((j: any) => ({
    id: jobId(j.url),
    title: j.title || "",
    company: j.company_name || "",
    location: locationLabel(j.location),
    remote: true,
    salary: "",
    description: stripHtml(String(j.description || "")).slice(0, 6000),
    url: j.url,
    source: "workingnomads" as const,
    sourceLabel: "Working Nomads",
    sourceUrl: "https://www.workingnomads.com",
    postedAt: dateIso(j.pub_date),
    tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : j.category_name ? [j.category_name] : [],
    locationRestrictions: [j.location || ""],
  })).filter((j: Job) => j.title && j.url);
}

function postedDaysToIso(value: string): string | null {
  const text = String(value || "").toLowerCase();
  if (!text) return null;
  if (/today|just now|few hours/.test(text)) return new Date().toISOString();
  const days = text.match(/(\d+)\s+day/);
  if (days) return new Date(Date.now() - Number(days[1]) * 86_400_000).toISOString();
  return null;
}

async function fetchIndeed(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.HASDATA_API_KEY;
  if (!key) return [];
  const role = (
    prefs.roles.split(/[,;/]/)[0] ||
    profile.roles[0] ||
    profile.focusLabel ||
    "software engineer"
  ).slice(0, 120);
  const locationRaw = (prefs.location || profile.location || "India").split(",")[0].trim();
  const isIndia = /india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon|gurugram/i.test(
    `${locationRaw} ${prefs.location}`,
  );
  const location = isIndia ? `${locationRaw}, India` : locationRaw || "India";
  const cacheKey = `indeed:${role.toLowerCase()}:${location.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  const transport = new StreamableHTTPClientTransport(
    new URL("https://mcp.hasdata.com/mcp?apis=indeed"),
    { requestInit: { headers: { "x-api-key": key } } },
  );
  const client = new Client(
    { name: "portfolio-job-search", version: "1.0.0" },
    { capabilities: {} },
  );
  try {
    await client.connect(transport);
    const result = await client.callTool({
      name: "hasdata_indeed_listing_getJobListings",
      arguments: {
        keyword: role,
        location,
        sort: "date",
        domain: isIndia ? "in.indeed.com" : "www.indeed.com",
        start: 0,
      },
    });
    const content = Array.isArray((result as any).content) ? (result as any).content[0] : null;
    if (!content || content.type !== "text") throw new Error("Indeed MCP returned no text");
    const outer = JSON.parse(String(content.text || "{}"));
    const payload = outer.json || outer;
    const raw = Array.isArray(payload.jobs) ? payload.jobs : [];
    const jobs: Job[] = raw.map((j: any) => {
      const loc = locationLabel(j.location || location);
      const salaryText = j.salary
        ? salary(j.salary.min, j.salary.max, "USD", j.salary.type || "")
        : "";
      const details = Array.isArray(j.details) ? j.details : [];
      return {
        id: jobId(j.url || `${j.title}-${j.company}-${loc}`),
        title: j.title || "",
        company: j.company || "",
        location: loc,
        remote: /remote/i.test(`${loc} ${details.join(" ")} ${j.description || ""}`),
        salary: salaryText,
        description: stripHtml(String(j.description || "")).slice(0, 6000),
        url: j.url || "",
        source: "indeed" as const,
        sourceLabel: "Indeed · HasData",
        sourceUrl: "https://www.indeed.com",
        postedAt: dateIso(j.isoDate || j.date),
        tags: [...details, ...(Array.isArray(j.benefits) ? j.benefits.slice(0, 3) : [])].slice(0, 8),
        locationRestrictions: [loc],
        experience: "",
        experienceMin: null,
        experienceMax: null,
      };
    }).filter((j: Job) => j.title && j.url);
    cache.set(cacheKey, { expires: Date.now() + 15 * 60 * 1000, data: jobs });
    return jobs;
  } finally {
    await client.close().catch(() => {});
  }
}

async function fetchCareerjet(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const affid = process.env.CAREERJET_AFFID;
  if (!affid) return [];
  const keywords = [
    prefs.roles.split(/[,;/]/)[0] || profile.roles[0] || profile.focusLabel,
    prefs.keywords,
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 160);
  const location = (prefs.location || profile.location || "India").slice(0, 120);
  const locale =
    process.env.CAREERJET_LOCALE ||
    (/india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon|gurugram/i.test(location)
      ? "en_IN"
      : /united kingdom|\buk\b|london/i.test(location)
        ? "en_GB"
        : /united states|\busa\b/i.test(location)
          ? "en_US"
          : "en_IN");
  const userIp = process.env.CAREERJET_USER_IP || "127.0.0.1";
  const url = `https://public.api.careerjet.net/search?locale_code=${encodeURIComponent(locale)}&keywords=${encodeURIComponent(keywords)}&location=${encodeURIComponent(location)}&affid=${encodeURIComponent(affid)}&user_ip=${encodeURIComponent(userIp)}&url=${encodeURIComponent(PUBLIC_URL)}&format=json`;
  const data = await getJson(url);
  return (data.jobs || []).map((j: any) => ({
    id: jobId(j.url),
    title: j.title || "",
    company: j.company || "",
    location: locationLabel(j.locations || location),
    remote: /remote/i.test(`${j.locations} ${j.description}`),
    salary: j.salary || "",
    description: stripHtml(String(j.description || "")).slice(0, 6000),
    url: j.url || "",
    source: "careerjet" as const,
    sourceLabel: "Careerjet",
    sourceUrl: "https://www.careerjet.co.in",
    postedAt: dateIso(j.date),
    tags: [],
    locationRestrictions: [j.locations || location],
  })).filter((j: Job) => j.title && j.url);
}

async function fetchNaukri(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  if (process.env.NAUKRI_ENABLED === "false") return [];
  if (!fs.existsSync(NAUKRI_SCRIPT) || !fs.existsSync(NAUKRI_PYTHON)) return [];

  const role = (
    prefs.internshipsOnly
      ? "internship"
      : prefs.roles.split(/[,;/]/)[0] ||
        profile.roles[0] ||
        profile.focusLabel ||
        "Software Engineer"
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const locations = [
    ...new Set(
      (prefs.location || profile.location || "India")
        .split(",")
        .map((item) =>
          item
            .replace(/\(.*?\)/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60),
        )
        .filter(Boolean),
    ),
  ].slice(0, 3);
  if (!locations.length) locations.push("India");

  const effectiveSeniority =
    prefs.seniority === "auto" ? profile.seniority : prefs.seniority;
  // Keep Naukri fast: one role and at most two cities. The other sources cover
  // the remaining locations.
  const naukriLocations = locations.slice(
    0,
    effectiveSeniority === "junior" ? 1 : 2,
  );
  const roles = prefs.internshipsOnly
    ? ["internship", "intern", "trainee"]
    : [role];

  const cacheKey = `naukri:${roles.join("|").toLowerCase()}:${naukriLocations.join("|").toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  const { stdout } = await execFileAsync(
    "xvfb-run",
    [
      "-a",
      NAUKRI_PYTHON,
      NAUKRI_SCRIPT,
      "--roles",
      ...roles,
      "--locations",
      ...naukriLocations,
      "--days",
      effectiveSeniority === "junior" ? "30" : "14",
      "--max-pages",
      "1",
      ...(effectiveSeniority === "junior" ? ["--max-exp", "2"] : []),
      "--json",
    ],
    {
      cwd: NAUKRI_DIR,
      timeout: 110_000,
      maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    },
  );

  const line = stdout
    .split("\n")
    .find((item) => item.startsWith("JSON|"));
  if (!line) throw new Error("Naukri scraper returned no job payload");

  const raw = JSON.parse(line.slice(5));
  console.log(
    `[naukri] ${roles.join(" / ")} | ${naukriLocations.join(", ")} | ${Array.isArray(raw) ? raw.length : 0} raw jobs`,
  );
  const jobs: Job[] = (Array.isArray(raw) ? raw : [])
    .map((j: any) => {
      const loc = String(j.location || naukriLocations[0]).slice(0, 120);
      const description = [
        j.title,
        j.company ? `Company: ${j.company}` : "",
        `Location: ${loc}`,
        j.experience ? `Experience: ${j.experience}` : "",
        j.description || "",
        j.skills || "",
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 6000);
      return {
        id: jobId(j.url),
        title: String(j.title || ""),
        company: String(j.company || ""),
        location: loc,
        remote: /remote/i.test(`${j.work_mode || ""} ${loc}`),
        salary: String(j.salary || ""),
        description,
        url: String(j.url || ""),
        source: "naukri" as const,
        sourceLabel: "Naukri",
        sourceUrl: "https://www.naukri.com",
        postedAt: postedDaysToIso(String(j.posted || "")),
        tags: [j.experience, j.work_mode, j.search_role].filter(Boolean).slice(0, 5),
        experience: String(j.experience || ""),
        experienceMin: parseExperienceText(String(j.experience || "")).min,
        experienceMax: parseExperienceText(String(j.experience || "")).max,
        locationRestrictions: [loc],
      };
    })
    .filter((j: Job) => j.title && j.url);

  cache.set(cacheKey, { expires: Date.now() + 15 * 60 * 1000, data: jobs });
  return jobs;
}

function firstRole(profile: JobProfile, prefs: JobPreferences): string {
  return (
    prefs.roles.split(/[,;/]/)[0] ||
    profile.roles[0] ||
    profile.focusLabel ||
    "professional"
  ).trim();
}

function countryName(location: string): string {
  const value = location.toLowerCase();
  if (/united kingdom|\buk\b|london|manchester|edinburgh/.test(value)) return "United Kingdom";
  if (/canada|toronto|vancouver|montreal/.test(value)) return "Canada";
  if (/australia|sydney|melbourne|brisbane|perth/.test(value)) return "Australia";
  if (/united states|\busa\b|new york|san francisco|seattle|austin|boston/.test(value)) return "United States";
  if (/singapore/.test(value)) return "Singapore";
  return "India";
}

function friendlyApiError(name: string, error: unknown): Error {
  const message = String((error as Error)?.message || error);
  if (/^401/.test(message)) {
    return new Error(`${name}: key rejected (401). Check the API key.`);
  }
  if (/^402/.test(message)) {
    return new Error(`${name}: plan limit or credits exhausted (402). ${message.replace(/^402:?\s*/, "")}`.trim());
  }
  if (/^403/.test(message)) {
    return new Error(`${name}: access denied (403). Check the plan permissions.`);
  }
  if (/^429/.test(message)) {
    return new Error(`${name}: rate limit or monthly quota reached (429).`);
  }
  if (/^422/.test(message)) {
    return new Error(`${name}: request rejected (422). ${message.replace(/^422:?\s*/, "")}`.slice(0, 240));
  }
  return new Error(`${name} ${message}`.slice(0, 240));
}

/**
 * LinkedIn has no public jobs API and blocks direct scraping from datacenter
 * IPs (HTTP 429). We discover LinkedIn job pages through HasData's Google SERP
 * (`site:linkedin.com/jobs/view`) instead, which returns title/company/location
 * without touching LinkedIn directly.
 */
async function fetchLinkedInSerp(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  if (process.env.LINKEDIN_ENABLED === "false") return [];
  if (!process.env.HASDATA_API_KEY) return [];

  const role = firstRole(profile, prefs);
  const location = (prefs.location || profile.location || "").trim();
  const city = location.split(",")[0]?.replace(/\(.*?\)/g, "").trim() || "";
  const query = `site:linkedin.com/jobs/view "${role}"${city ? ` ${city}` : ""}`;
  const country = countryCode(location);
  const cacheKey = `linkedin:${query.toLowerCase()}:${country}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  let data: any;
  try {
    data = await googleSerp({
      q: query,
      gl: country,
      hl: "en",
      num: 20,
      // Google freshness window; defaults to the past week.
      tbs: process.env.LINKEDIN_SERP_WINDOW || "qdr:w",
    });
  } catch (error) {
    throw new Error(`LinkedIn (HasData SERP): ${(error as Error).message}`);
  }

  const organic: any[] = Array.isArray(data?.organicResults)
    ? data.organicResults
    : Array.isArray(data?.organic_results)
      ? data.organic_results
      : [];

  const postedFromText = (text: string): string | null => {
    const match = text.match(/(\d+)\s+(minute|hour|day|week|month)s?\s+ago/i);
    if (!match) return null;
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const ms =
      unit === "minute"
        ? 60_000
        : unit === "hour"
          ? 3_600_000
          : unit === "day"
            ? 86_400_000
            : unit === "week"
              ? 7 * 86_400_000
              : 30 * 86_400_000;
    return new Date(Date.now() - amount * ms).toISOString();
  };

  const titleCase = (value: string) =>
    value.replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

  const jobs: Job[] = [];
  for (const item of organic) {
    const rawUrl = String(item.link || item.url || "");
    if (!/linkedin\.com\/jobs\/view\//i.test(rawUrl)) continue;

    let url = rawUrl;
    try {
      const parsed = new URL(rawUrl);
      parsed.search = "";
      parsed.hash = "";
      url = parsed.toString();
    } catch {
      /* keep the original URL */
    }

    const snippet = stripHtml(String(item.snippet || item.description || ""));
    let title = String(item.title || "")
      .replace(/\s*\|\s*LinkedIn\s*$/i, "")
      .split("|")[0]
      .trim();
    let company = "";
    let place = "";

    const applied = snippet.match(/Apply for (.+?) at (.+?) in ([^.]+)\./i);
    if (applied) {
      title = applied[1].trim() || title;
      company = applied[2].trim();
      place = applied[3].trim();
    } else {
      const at = title.match(/^(.*?)\s+at\s+(.+?)(?:\s+[—–-]\s+.*)?$/i);
      if (at) {
        title = at[1].trim();
        company = at[2].trim();
      }
      const inSnippet = snippet.match(/\bat\s+(.+?)\s+in\s+([^.]+)\./i);
      if (!company && inSnippet) {
        company = inSnippet[1].trim();
        place = inSnippet[2].trim();
      }
      if (!place) {
        const located = snippet.match(
          /(?:in|Location:)\s*([A-Z][^.]*?(?:India|Karnataka|Maharashtra|Telangana|Tamil Nadu|Delhi|Haryana|Remote)[^.]*)/i,
        );
        if (located) place = located[1].trim();
      }
    }

    if (!place) {
      const dashed = title.match(/[—–-]\s*([^—–-]+)$/);
      if (dashed) place = dashed[1].trim();
    }
    if (!company) {
      const slug = url.match(/\/jobs\/view\/(?:.*-)?at-([a-z0-9-]+?)-\d+/i);
      if (slug) company = titleCase(slug[1]);
    }

    const finalLocation = locationLabel(place || location || "India");
    jobs.push({
      id: jobId(url),
      title: title || "LinkedIn role",
      company: company || "LinkedIn",
      location: finalLocation,
      remote: /\bremote\b/i.test(`${finalLocation} ${title}`),
      salary: "",
      description: (snippet || title).slice(0, 6000),
      url,
      source: "linkedin" as const,
      sourceLabel: "LinkedIn",
      sourceUrl: "https://www.linkedin.com/jobs/",
      postedAt: postedFromText(`${item.title || ""} ${snippet}`),
      tags: ["LinkedIn"],
      locationRestrictions: [place, location].filter(Boolean),
    });
  }

  cache.set(cacheKey, { expires: Date.now() + 15 * 60 * 1000, data: jobs });
  return jobs;
}

const LINKEDIN_JOBS_SCRIPT = path.resolve("server/linkedin_jobs.py");
const linkedInJobsCache = new Map<string, { expires: number; data: Job[] }>();

async function fetchLinkedInBrowser(
  profile: JobProfile,
  prefs: JobPreferences,
): Promise<Job[]> {
  if (process.env.LINKEDIN_BROWSER_ENABLED === "false") return [];
  const role = firstRole(profile, prefs).replace(/\s+/g, " ").trim().slice(0, 100);
  const location = linkedInSearchLocation(prefs.location || profile.location);
  if (!role || !fs.existsSync(LINKEDIN_JOBS_SCRIPT) || !fs.existsSync(NAUKRI_PYTHON)) {
    return [];
  }
  const queries =
    prefs.seniority === "junior" ? [role, `${role} fresher`] : [role];
  const cacheKey = `linkedin-browser:${queries.join("|").toLowerCase()}:${location.toLowerCase()}`;
  const cached = linkedInJobsCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data;

  const { stdout } = await execFileAsync(
    NAUKRI_PYTHON,
    [
      LINKEDIN_JOBS_SCRIPT,
      "--queries",
      ...queries,
      "--location",
      location,
      "--limit",
      "30",
    ],
    {
      cwd: process.cwd(),
      timeout: 90_000,
      maxBuffer: 12 * 1024 * 1024,
      env: { ...process.env, HOME: process.env.HOME || process.cwd() },
    },
  );
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .reverse()
    .find((entry) => entry.startsWith("JSON|"));
  if (!line) return [];
  const rows = JSON.parse(line.slice(5));
  if (!Array.isArray(rows)) return [];

  const relativeDate = (value: string): string | null => {
    const match = String(value || "").match(
      /(\d+)\s+(minute|hour|day|week|month)s?\s+ago/i,
    );
    if (!match) return null;
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const ms =
      unit === "minute"
        ? 60_000
        : unit === "hour"
          ? 3_600_000
          : unit === "day"
            ? 86_400_000
            : unit === "week"
              ? 7 * 86_400_000
              : 30 * 86_400_000;
    return new Date(Date.now() - amount * ms).toISOString();
  };

  const jobs = rows
    .map((row: any): Job | null => {
      const url = String(row.url || "").trim();
      const title = String(row.title || "").trim();
      if (!url || !title) return null;
      const company = String(row.company || "LinkedIn").trim() || "LinkedIn";
      const place = String(row.location || location).trim();
      const postedText = String(row.postedText || "").trim();
      return {
        id: jobId(url),
        title,
        company,
        location: locationLabel(place),
        remote: /\bremote\b/i.test(`${place} ${title}`),
        salary: "",
        description: `${title} at ${company}. ${place}.${postedText ? ` ${postedText}.` : ""}`,
        url,
        source: "linkedin-browser" as const,
        sourceLabel: "LinkedIn · browser",
        sourceUrl: "https://www.linkedin.com/jobs/",
        postedAt: dateIso(row.postedAt) || relativeDate(postedText),
        tags: ["LinkedIn", "Browser"],
        locationRestrictions: [place].filter(Boolean),
      };
    })
    .filter((job: Job | null): job is Job => Boolean(job));

  linkedInJobsCache.set(cacheKey, {
    expires: Date.now() + 15 * 60 * 1000,
    data: jobs,
  });
  return jobs;
}

export async function fetchLinkedIn(
  profile: JobProfile,
  prefs: JobPreferences,
): Promise<Job[]> {
  if (process.env.LINKEDIN_ENABLED === "false") return [];
  const results = await Promise.allSettled([
    fetchLinkedInBrowser(profile, prefs),
    fetchLinkedInSerp(profile, prefs),
  ]);
  const jobs = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  );
  if (!jobs.length) {
    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => String(result.reason?.message || result.reason));
    if (errors.length === results.length && errors.length) {
      throw new Error(`LinkedIn: ${errors.join(" · ").slice(0, 240)}`);
    }
    return [];
  }
  const byUrl = new Map<string, Job>();
  for (const job of jobs) {
    const existing = byUrl.get(job.url);
    if (!existing || job.description.length > existing.description.length) {
      byUrl.set(job.url, job);
    }
  }
  return [...byUrl.values()];
}

function jobSpySafe(value: string): string {
  return value
    .replace(/["'`$\\\n\r;&|<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

async function fetchJobSpy(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  if (process.env.JOBSPY_ENABLED === "false") return [];
  const url = process.env.JOBSPY_MCP_URL || "http://127.0.0.1:9423/sse";
  const role = jobSpySafe(firstRole(profile, prefs));
  const location = jobSpySafe(
    (prefs.location || profile.location || "India").split(",")[0] || "India",
  );
  if (!role) return [];

  const transport = new SSEClientTransport(new URL(url));
  const client = new Client(
    { name: "portfolio-job-search", version: "1.0.0" },
    { capabilities: {} },
  );

  try {
    await client.connect(transport);
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("JobSpy MCP timed out")), 150_000);
    });
    const result = (await Promise.race([
      client.callTool({
        name: "search_jobs",
        arguments: {
          siteNames: process.env.JOBSPY_SITES || "indeed",
          searchTerm: role,
          location,
          resultsWanted: Math.min(50, Math.max(5, Number(process.env.JOBSPY_RESULTS || 20))),
          hoursOld: prefs.seniority === "junior" ? 720 : 336,
          countryIndeed: countryName(location),
          descriptionFormat: "markdown",
          linkedinFetchDescription: false,
          verbose: 0,
          format: "json",
          timeout: 140_000,
        },
      }),
      timeout,
    ])) as any;

    const content = Array.isArray(result?.content) ? result.content[0] : null;
    if (!content || content.type !== "text") throw new Error("JobSpy MCP returned no text");
    const payload = JSON.parse(String(content.text || "{}"));
    const raw = Array.isArray(payload.jobs) ? payload.jobs : [];

    const jobs: Job[] = raw
      .map((j: any) => {
        const site = String(j.site || "indeed");
        const jobUrl = String(j.jobUrl || j.jobUrlDirect || "");
        const loc =
          String(j.location || "").trim() ||
          [j.city, j.state, j.country].filter(Boolean).join(", ");
        const min = Number(j.minAmount);
        const max = Number(j.maxAmount);
        const salaryText =
          String(j.salary || "").trim() ||
          (Number.isFinite(min) || Number.isFinite(max)
            ? [min, max]
                .filter((n) => Number.isFinite(n))
                .map((n) => Math.round(n).toLocaleString("en-US"))
                .join(" – ") + (j.salaryCurrency ? ` ${j.salaryCurrency}` : "")
            : "");
        return {
          id: jobId(jobUrl || `${j.title}-${j.company}-${loc}`),
          title: String(j.title || j.jobTitle || ""),
          company: String(j.company || j.companyName || ""),
          location: locationLabel(loc),
          remote: Boolean(j.isRemote) || /remote/i.test(loc),
          salary: salaryText,
          description: stripHtml(String(j.description || j.jobSummary || "")).slice(0, 6000),
          url: jobUrl,
          source: "jobspy" as const,
          sourceLabel: `JobSpy · ${site}`,
          sourceUrl: site === "indeed" ? "https://www.indeed.com" : "https://www.linkedin.com/jobs/",
          postedAt: dateIso(j.datePosted),
          tags: [site, j.jobType, j.jobLevel].filter(Boolean).slice(0, 5),
          locationRestrictions: [loc],
        };
      })
      .filter((j: Job) => j.title && j.url);

    return jobs;
  } catch (error) {
    throw new Error(`JobSpy: ${(error as Error).message}`.slice(0, 240));
  } finally {
    await client.close().catch(() => {});
  }
}

function lazeeRoleFor(value: string): string {
  const role = value.toLowerCase();
  if (/\bfront[\s-]?end|react|ui developer|angular|vue\b/.test(role)) return "frontend";
  if (/\bback[\s-]?end|api developer|node(?:\.js)?|\bjava\b|python|golang|\.net\b/.test(role)) {
    return "backend";
  }
  if (/full[\s-]?stack/.test(role)) return "fullstack";
  if (/machine learning|\bml\b|\bai\b|artificial intelligence|data scien/.test(role)) return "ai-ml";
  if (/data engineer|data analyst|analytics engineer|business intelligence|\bbi\b/.test(role)) return "data";
  if (/devops|sre|site reliability|cloud|platform engineer|infrastructure/.test(role)) return "devops";
  if (/security|cyber|soc analyst|penetration/.test(role)) return "security";
  if (/\bqa\b|quality assurance|test engineer|sdet|automation tester/.test(role)) return "qa";
  if (/mobile|android|ios|flutter|react native/.test(role)) return "mobile";
  if (/hardware|embedded|firmware|electronics/.test(role)) return "hardware";
  if (/product manager|product owner|program manager|project manager/.test(role)) return "product";
  if (/designer|ux|ui\/ux|user experience/.test(role)) return "design";
  if (/sales|account executive|business development/.test(role)) return "sales";
  if (/marketing|growth|seo|content/.test(role)) return "marketing";
  if (/customer success|support engineer|solutions engineer/.test(role)) return "support";
  if (/software|engineer|developer|architect|tech lead/.test(role)) return "engineering";
  return "";
}

function lazeeRegionFor(location: string): string {
  const value = location.toLowerCase();
  if (/india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh/.test(value)) {
    return "india";
  }
  if (/united states|\busa\b|\bus\b|new york|san francisco|seattle|austin|boston|chicago|los angeles/.test(value)) {
    return "us";
  }
  if (/united kingdom|\buk\b|london|manchester|edinburgh/.test(value)) return "uk";
  if (/canada|toronto|vancouver|montreal/.test(value)) return "canada";
  if (/australia|sydney|melbourne|brisbane|perth|new zealand/.test(value)) return "australia";
  if (/singapore/.test(value)) return "singapore";
  if (/japan|tokyo/.test(value)) return "japan";
  if (/europe|germany|berlin|munich|france|paris|netherlands|amsterdam|spain|madrid|ireland|dublin|poland|warsaw|sweden|stockholm|portugal|lisbon/.test(value)) {
    return "europe";
  }
  if (/dubai|abu dhabi|saudi|riyadh|qatar|doha|middle east/.test(value)) return "middle-east";
  if (/brazil|mexico|argentina|chile|colombia|latam|latin america/.test(value)) return "latam";
  if (/asia|hong kong|korea|seoul|taiwan|taipei|malaysia|kuala lumpur|indonesia|jakarta|vietnam|thailand|bangkok/.test(value)) {
    return "asia";
  }
  return "";
}

function lazeeLevelFor(seniority: JobPreferences["seniority"]): string {
  if (seniority === "junior") return "entry";
  if (seniority === "senior") return "senior";
  if (seniority === "lead") return "staff";
  return "mid";
}

async function fetchLazee(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  if (process.env.LAZEE_ENABLED === "false" || !hasLazeeConnection()) return [];

  const role = firstRole(profile, prefs);
  const location = prefs.location || profile.location || "";
  const mappedRole = lazeeRoleFor(role);
  const args: Record<string, unknown> = {
    query: role.slice(0, 100),
    limit: Math.min(25, Math.max(5, Number(process.env.LAZEE_RESULTS || 25))),
    posted_after: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10),
  };
  if (mappedRole) args.role = [mappedRole];
  const region = lazeeRegionFor(location);
  if (region) args.region = [region];
  if (prefs.seniority !== "auto") args.level = [lazeeLevelFor(prefs.seniority)];
  if (prefs.remoteOnly || /remote/i.test(location)) args.workplace = ["remote"];

  type LazeePayload = {
    jobs?: unknown[];
    data?: unknown[];
    results?: unknown[];
    meta?: { calls_remaining?: number; total?: number };
  };
  const payload = (await callLazeeTool("search_jobs", args)) as unknown;
  const objectPayload =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as LazeePayload)
      : null;
  const rows: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(objectPayload?.jobs)
      ? objectPayload.jobs
      : Array.isArray(objectPayload?.data)
        ? objectPayload.data
        : Array.isArray(objectPayload?.results)
          ? objectPayload.results
          : [];
  if (objectPayload?.meta?.calls_remaining != null) {
    console.log(`[lazee] ${rows.length} jobs · calls remaining ${objectPayload.meta.calls_remaining}`);
  }

  return rows
    .map((raw): Job | null => {
      const row = (raw || {}) as Record<string, unknown>;
      const title = String(row.title || row.job_title || "").trim();
      const company = String(row.company || row.company_name || "").trim();
      const url = String(row.url || row.apply_url || row.job_url || "").trim();
      if (!title || !url) return null;
      const loc = String(row.location || "").trim();
      const workplace = String(row.workplace || "").trim();
      const roleTag = String(row.role || "").trim();
      const level = String(row.level || "").trim();
      const platform = String(row.platform || "").trim();
      const department = String(row.department || "").trim();
      const employment = String(row.employment_type || "").trim();
      const compensation =
        String(row.compensation || row.salary_text || "").trim() ||
        salary(
          Number((row.salary as Record<string, unknown>)?.min) || undefined,
          Number((row.salary as Record<string, unknown>)?.max) || undefined,
          String((row.salary as Record<string, unknown>)?.currency || ""),
          String((row.salary as Record<string, unknown>)?.period || ""),
        );
      const description = [
        `${title} at ${company}.`,
        loc,
        roleTag || department,
        level,
        employment,
        compensation,
        platform ? `Hiring platform: ${platform}.` : "",
      ]
        .filter(Boolean)
        .join(" ");

      return {
        id: String(row.id || jobId(url || `${title}-${company}-${loc}`)),
        title,
        company,
        location: locationLabel(loc),
        remote: workplace.toLowerCase() === "remote" || /remote/i.test(loc),
        salary: compensation,
        description,
        url,
        source: "lazee" as const,
        sourceLabel: platform ? `Lazee · ${platform}` : "Lazee.dev",
        sourceUrl: "https://lazee.dev/careers",
        postedAt: dateIso(row.posted_at || row.postedAt || row.first_seen_at),
        tags: [roleTag, level, workplace, platform].filter(Boolean).slice(0, 6),
        locationRestrictions: [loc].filter(Boolean),
      };
    })
    .filter((job): job is Job => Boolean(job));
}

async function fetchTheirStack(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.THEIRSTACK_API_KEY;
  if (!key) return [];
  const role = firstRole(profile, prefs);
  const location = (prefs.location || profile.location || "").trim();
  const body: Record<string, unknown> = {
    job_title_or: [role],
    posted_at_max_age_days: prefs.seniority === "junior" ? 30 : 14,
    limit: Math.min(25, Number(process.env.THEIRSTACK_LIMIT || 25)),
    page: 0,
  };
  if (prefs.seniority === "junior") body.job_seniority_or = ["junior"];
  if (location) body.job_country_code_or = [countryCode(location).toUpperCase()];
  else body.workplace_types_or = ["remote"];
  if (prefs.remoteOnly) body.workplace_types_or = ["remote"];

  const cacheKey = `theirstack:${JSON.stringify(body)}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  let data: any;
  try {
    data = await postJson("https://api.theirstack.com/v1/jobs/search", body, {
      Authorization: `Bearer ${key}`,
    }, 28_000);
  } catch (error) {
    throw friendlyApiError("TheirStack", error);
  }

  const jobs: Job[] = (data.data || [])
    .map((j: any) => {
      const url = j.final_url || j.url || "";
      return {
        id: jobId(url || String(j.id)),
        title: j.job_title || "",
        company: j.company || "",
        location: locationLabel(
          j.short_location ||
            j.location ||
            (j.country && j.country !== "IN" ? j.country : j.country === "IN" ? "India" : ""),
        ),
        remote: Boolean(j.remote),
        salary:
          j.salary_string ||
          (j.min_annual_salary
            ? salary(
                j.min_annual_salary,
                j.max_annual_salary ?? undefined,
                j.salary_currency ?? undefined,
              )
            : ""),
        description: stripHtml(String(j.description || "")).slice(0, 6000),
        url,
        source: "theirstack" as const,
        sourceLabel: "TheirStack",
        sourceUrl: "https://theirstack.com",
        postedAt: dateIso(j.date_posted),
        level: providerLevel(j.seniority),
        tags: [j.seniority, ...((j.technology_slugs as string[]) || []).slice(0, 5)]
          .filter(Boolean)
          .slice(0, 8),
        locationRestrictions: [j.location, j.short_location, j.long_location, j.country]
          .filter(Boolean),
      };
    })
    .filter((j: Job) => j.title && j.url);

  cache.set(cacheKey, { expires: Date.now() + 10 * 60 * 1000, data: jobs });
  return jobs;
}

async function fetchHirebase(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.HIREBASE_API_KEY;
  if (!key) return [];
  const role = firstRole(profile, prefs);
  const location = (prefs.location || profile.location || "").trim();
  const city = location.split(",")[0]?.replace(/\(.*?\)/g, "").trim() || "";

  const body: Record<string, unknown> = {
    job_titles: [role],
    days_ago: prefs.seniority === "junior" ? 30 : 14,
    limit: Math.min(100, Number(process.env.HIREBASE_LIMIT || 25)),
    page: 1,
    sort_by: "date_posted",
    sort_order: "desc",
  };
  if (prefs.seniority === "junior") body.experience = ["Entry", "Junior"];

  if (prefs.remoteOnly) {
    body.location_types = ["Remote"];
  } else if (location) {
    body.geo_locations = [{ city, country: countryName(location) }];
    body.geofilter_params = { mode: "auto", radius: 50, unit: "km" };
  }

  const cacheKey = `hirebase:${JSON.stringify(body)}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  let data: any;
  try {
    data = await postJson("https://api.hirebase.org/v2/jobs/search", body, {
      "x-api-key": key,
    }, 28_000);
  } catch (error) {
    throw friendlyApiError("Hirebase", error);
  }

  const jobs: Job[] = (data.jobs || [])
    .map((j: any) => {
      const locations: string[] = (j.locations || [])
        .map((l: any) => [l.city, l.region, l.country].filter(Boolean).join(", "))
        .filter(Boolean);
      const yoe = j.yoe_range;
      return {
        id: jobId(j.application_link || j._id || ""),
        title: j.job_title || "",
        company: j.company_name || "",
        location: locationLabel(locations[0] || j.location_raw || ""),
        remote: /remote/i.test(String(j.location_type || "")),
        salary: j.salary_range
          ? salary(
              j.salary_range.min ?? undefined,
              j.salary_range.max ?? undefined,
              j.salary_range.currency ?? undefined,
              j.salary_range.period ?? undefined,
            )
          : "",
        description: stripHtml(String(j.description || "")).slice(0, 6000),
        url: j.application_link || "",
        source: "hirebase" as const,
        sourceLabel: "Hirebase",
        sourceUrl: "https://www.hirebase.org",
        postedAt: dateIso(j.date_posted),
        level: providerLevel(j.experience_level),
        tags: [
          ...((j.technologies as string[]) || []).slice(0, 5),
          j.job_board,
          j.experience_level,
        ]
          .filter(Boolean)
          .slice(0, 8),
        experience: experienceLabel(yoe?.min, yoe?.max),
        experienceMin: yoe?.min ?? null,
        experienceMax: yoe?.max ?? null,
        locationRestrictions: locations,
      };
    })
    .filter((j: Job) => j.title && j.url);

  cache.set(cacheKey, { expires: Date.now() + 10 * 60 * 1000, data: jobs });
  return jobs;
}

function searchQuery(profile: JobProfile, prefs: JobPreferences): string {
  return [
    prefs.roles || profile.roles.slice(0, 2).join(" "),
    prefs.keywords,
    prefs.location ? `in ${prefs.location}` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 200);
}

function countryCode(location: string): string {
  const value = location.toLowerCase();
  if (/india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh/.test(value)) return "in";
  if (/united kingdom|\buk\b|london|manchester|edinburgh/.test(value)) return "gb";
  if (/canada|toronto|vancouver|montreal/.test(value)) return "ca";
  if (/australia|sydney|melbourne|brisbane|perth/.test(value)) return "au";
  if (/united states|\busa\b|new york|san francisco|seattle|austin|boston/.test(value)) return "us";
  if (/singapore/.test(value)) return "sg";
  return "in";
}

async function fetchJSearch(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.JSEARCH_API_KEY;
  if (!key) return [];

  const role = (
    prefs.roles.split(/[,;/]/)[0] ||
    profile.roles[0] ||
    profile.focusLabel ||
    "software engineer"
  ).trim();
  const location = (prefs.location || profile.location || "").trim();
  const city = location.split(",")[0]?.trim() || "";
  const query = [role, prefs.keywords, city ? `in ${city}` : ""]
    .filter(Boolean)
    .join(" ")
    .slice(0, 200);
  const country = countryCode(location);

  const cacheKey = `jsearch:${query.toLowerCase()}:${country}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  // JSearch is published on RapidAPI and, directly, by OpenWeb Ninja.
  // OpenWeb Ninja keys start with "ak_" and use the api.openwebninja.com host.
  const direct = /^ak_/.test(key);
  const pages = Math.min(10, Math.max(1, Number(process.env.JSEARCH_PAGES || 3)));
  const url = direct
    ? `https://api.openwebninja.com/jsearch/search-v2?query=${encodeURIComponent(query)}&country=${country}&page=1&num_pages=${pages}&date_posted=${JSEARCH_DATE_POSTED}`
    : `https://jsearch.p.rapidapi.com/search-v2?query=${encodeURIComponent(query)}&country=${country}&page=1&num_pages=${pages}&date_posted=${JSEARCH_DATE_POSTED}`;
  const headers: Record<string, string> = direct
    ? { "x-api-key": key, Accept: "application/json" }
    : {
        "X-RapidAPI-Key": key,
        "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
        Accept: "application/json",
      };

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(18_000) });
  if (!res.ok) {
    let detail = "";
    try {
      const raw = await res.text();
      detail = String(JSON.parse(raw)?.message || raw).slice(0, 160);
    } catch {
      /* ignore */
    }
    if (res.status === 403 && /not subscribed/i.test(detail)) {
      throw new Error(
        "JSearch: this RapidAPI key is not subscribed to the API. Subscribe to the Basic plan, or use an OpenWeb Ninja key from app.openwebninja.com.",
      );
    }
    if (res.status === 401) {
      throw new Error(
        direct
          ? "JSearch rejected the OpenWeb Ninja key (401). Re-copy it from app.openwebninja.com → API keys."
          : "JSearch rejected the RapidAPI key (401). Check JSEARCH_API_KEY.",
      );
    }
    if (res.status === 402) {
      throw new Error("JSearch quota exhausted on this plan (402). Check usage on your dashboard.");
    }
    if (res.status === 429) {
      throw new Error("JSearch rate limit reached (429). Wait a minute or upgrade the plan.");
    }
    throw new Error(`JSearch ${res.status}${detail ? `: ${detail}` : ""}`);
  }

  const data = await res.json();
  const raw: any[] = direct
    ? data?.data?.jobs || []
    : Array.isArray(data?.data)
      ? data.data
      : data?.data?.jobs || [];

  const jobs: Job[] = raw
    .map((j: any) => {
      const publisher = String(j.job_publisher || "").trim();
      const loc =
        [j.job_city, j.job_state, j.job_country].filter(Boolean).join(", ") ||
        j.job_location ||
        (j.job_is_remote ? "Remote" : "");
      const salaryText =
        j.job_min_salary || j.job_max_salary
          ? salary(j.job_min_salary, j.job_max_salary, j.job_salary_currency, j.job_salary_period)
          : j.job_salary_string || "";
      return {
        id: jobId(j.job_apply_link || j.job_google_link || j.job_id),
        title: j.job_title || "",
        company: j.employer_name || "",
        location: locationLabel(loc),
        remote: Boolean(j.job_is_remote),
        salary: salaryText,
        description: stripHtml(String(j.job_description || "")).slice(0, 6000),
        url: j.job_apply_link || j.job_google_link || "",
        source: "jsearch" as const,
        sourceLabel: publisher ? `${publisher} · JSearch` : "JSearch",
        sourceUrl: direct
          ? "https://www.openwebninja.com/api/jsearch"
          : "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch",
        postedAt: dateIso(j.job_posted_at_datetime_utc || j.job_posted_at),
        tags: [
          j.job_employment_type,
          publisher,
          ...(Array.isArray(j.job_required_skills) ? j.job_required_skills.slice(0, 4) : []),
        ]
          .filter(Boolean)
          .slice(0, 8),
        locationRestrictions: [j.job_location, j.job_city, j.job_state, j.job_country].filter(
          Boolean,
        ),
      };
    })
    .filter((j: Job) => j.title && j.url);

  cache.set(cacheKey, { expires: Date.now() + 10 * 60 * 1000, data: jobs });
  return jobs;
}

async function fetchSerpApi(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.SERPAPI_KEY;
  if (!key) return [];
  const gl = countryCode(prefs.location);
  const query = searchQuery(profile, prefs);
  const url = `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(query)}&location=${encodeURIComponent(prefs.location || "India")}&gl=${gl}&hl=en&api_key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": UA },
    signal: AbortSignal.timeout(18_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const data = await res.json();
  return (data.jobs_results || []).map((j: any) => {
    const via = String(j.via || "").trim();
    const applyLink = j.apply_options?.[0]?.link || j.share_link || "";
    return {
      id: jobId(applyLink || j.job_id),
      title: j.title || "",
      company: j.company_name || "",
      location: j.location || "",
      remote: /remote/i.test(`${j.location} ${j.description}`),
      salary: j.detected_extensions?.salary || "",
      description: stripHtml(String(j.description || "")).slice(0, 6000),
      url: applyLink,
      source: "serpapi" as const,
      sourceLabel: via ? `${via} · Google Jobs` : "Google Jobs",
      sourceUrl: "https://serpapi.com",
      postedAt: dateIso(j.detected_extensions?.posted_at),
      tags: [via, j.detected_extensions?.schedule_type].filter(Boolean).slice(0, 8),
      locationRestrictions: [j.location || ""],
    };
  }).filter((j: Job) => j.title && j.url);
}

const PROVIDERS: Provider[] = [
  { source: "remotive", label: "Remotive", sourceUrl: "https://remotive.com", fetch: fetchRemotive },
  { source: "arbeitnow", label: "Arbeitnow", sourceUrl: "https://www.arbeitnow.com", fetch: fetchArbeitnow },
  { source: "himalayas", label: "Himalayas", sourceUrl: "https://himalayas.app", fetch: fetchHimalayas },
  { source: "remoteok", label: "Remote OK", sourceUrl: "https://remoteok.com", fetch: fetchRemoteOk },
  { source: "jobicy", label: "Jobicy", sourceUrl: "https://jobicy.com", fetch: fetchJobicy },
  { source: "weworkremotely", label: "We Work Remotely", sourceUrl: "https://weworkremotely.com", fetch: fetchWwr },
  { source: "workingnomads", label: "Working Nomads", sourceUrl: "https://www.workingnomads.com", fetch: fetchWorkingNomads },
  { source: "naukri", label: "Naukri", sourceUrl: "https://www.naukri.com", fetch: fetchNaukri },
  ...(process.env.JOBSPY_ENABLED !== "false"
    ? [{ source: "jobspy" as const, label: "JobSpy (Indeed)", sourceUrl: "https://github.com/Bunsly/JobSpy", fetch: fetchJobSpy }]
    : []),
  ...(process.env.LAZEE_ENABLED !== "false"
    ? [{ source: "lazee" as const, label: "Lazee.dev", sourceUrl: "https://lazee.dev/careers", fetch: fetchLazee }]
    : []),
  ...(process.env.HASDATA_API_KEY
    ? [{ source: "indeed" as const, label: "Indeed (HasData)", sourceUrl: "https://www.indeed.com", fetch: fetchIndeed }]
    : []),
  ...(process.env.CAREERJET_AFFID
    ? [{ source: "careerjet" as const, label: "Careerjet", sourceUrl: "https://www.careerjet.co.in", fetch: fetchCareerjet }]
    : []),
  ...(process.env.JSEARCH_API_KEY
    ? [{ source: "jsearch" as const, label: "JSearch (LinkedIn / Indeed)", sourceUrl: "https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch", fetch: fetchJSearch }]
    : []),
  ...(process.env.SERPAPI_KEY
    ? [{ source: "serpapi" as const, label: "SerpAPI (Google Jobs)", sourceUrl: "https://serpapi.com", fetch: fetchSerpApi }]
    : []),
  ...(process.env.THEIRSTACK_ENABLED !== "false" && process.env.THEIRSTACK_API_KEY
    ? [{ source: "theirstack" as const, label: "TheirStack", sourceUrl: "https://theirstack.com", fetch: fetchTheirStack }]
    : []),
  ...(process.env.HIREBASE_API_KEY
    ? [{ source: "hirebase" as const, label: "Hirebase", sourceUrl: "https://www.hirebase.org", fetch: fetchHirebase }]
    : []),
];

/* ------------------------------------------------------------------ */
/*  Analysis + matching                                               */
/* ------------------------------------------------------------------ */

const DOMAIN_SEARCH: Record<Domain, string[]> = {
  cloud: ["cloud", "aws", "azure", "gcp", "kubernetes", "terraform", "docker", "devops", "platform", "sre", "infrastructure", "ci/cd", "observability", "linux"],
  ai: ["ai", "machine learning", "ml", "llm", "rag", "langchain", "openai", "pytorch", "tensorflow", "nlp", "data", "embeddings", "mlops"],
  data: ["data", "analytics", "sql", "pipeline", "warehouse", "spark", "airflow", "dbt", "bigquery", "snowflake", "etl"],
  frontend: ["frontend", "front-end", "react", "next.js", "typescript", "javascript", "ui", "design system", "accessibility", "web"],
  backend: ["backend", "back-end", "api", "node", "python", "java", "go", "microservices", "postgresql", "distributed", "platform"],
  mobile: ["mobile", "ios", "android", "swift", "kotlin", "flutter", "react native", "app"],
  design: ["design", "product design", "ux", "ui", "figma", "design system", "interaction", "visual", "brand"],
  security: ["security", "cyber", "iam", "soc", "threat", "compliance", "devsecops", "zero trust", "vulnerability"],
  product: ["product manager", "product", "roadmap", "discovery", "strategy", "stakeholder"],
  fullstack: ["full-stack", "full stack", "react", "node", "typescript", "python", "api", "postgresql"],
  general: [],
};

const TECH_TERMS = [
  "AWS", "Azure", "GCP", "Kubernetes", "Docker", "Terraform", "EKS", "ECS", "Lambda", "S3", "IAM", "VPC",
  "CI/CD", "Jenkins", "GitHub Actions", "Argo CD", "Ansible", "Linux", "Prometheus", "Grafana", "OpenTelemetry",
  "Datadog", "FinOps", "SOC 2", "ISO 27001", "threat modelling", "incident response", "SLOs", "observability",
  "Python", "Go", "Java", "TypeScript", "JavaScript", "React", "Next.js", "Node.js", "PostgreSQL", "MongoDB",
  "Redis", "Kafka", "GraphQL", "REST", "LangChain", "RAG", "LLM", "OpenAI", "PyTorch", "TensorFlow", "MLOps",
  "Figma", "design systems", "Swift", "Kotlin", "Flutter", "React Native", "service mesh", "Zero Trust",
  "HIPAA", "SOC 2", "PCI DSS", "GDPR", "FedRAMP", "HITRUST", "ISO 27001",
];

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function periodRange(period: string): { start: Date; end: Date } | null {
  const text = String(period || "").toLowerCase();
  if (!text.trim()) return null;
  const monthMatches = [
    ...text.matchAll(
      /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s*((?:19|20)\d{2})\b/gi,
    ),
  ];
  const yearMatches = [...text.matchAll(/\b((?:19|20)\d{2})\b/g)];
  if (!monthMatches.length && !yearMatches.length) return null;

  let start: Date;
  if (monthMatches[0]) {
    start = new Date(
      Number(monthMatches[0][2]),
      MONTH_INDEX[monthMatches[0][1].toLowerCase()] ?? 0,
      1,
    );
  } else {
    start = new Date(Number(yearMatches[0][1]), 0, 1);
  }

  const ongoing = /present|current|now|ongoing|till date|to date/i.test(text);
  let end: Date;
  if (ongoing) {
    end = new Date();
  } else if (monthMatches.length > 1) {
    const last = monthMatches[monthMatches.length - 1];
    end = new Date(
      Number(last[2]),
      (MONTH_INDEX[last[1].toLowerCase()] ?? 0) + 1,
      0,
      23,
      59,
      59,
    );
  } else if (yearMatches.length > 1) {
    end = new Date(Number(yearMatches[yearMatches.length - 1][1]), 11, 31, 23, 59, 59);
  } else {
    end = new Date(start.getFullYear(), 11, 31, 23, 59, 59);
  }
  if (end.getTime() < start.getTime()) {
    return { start: end, end: start };
  }
  return { start, end };
}

function experienceYears(rows: Array<{ period: string }>): number {
  const intervals = rows
    .map((row) => periodRange(row.period))
    .filter((value): value is { start: Date; end: Date } => Boolean(value))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (!intervals.length) return 0;
  const merged: Array<{ start: Date; end: Date }> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval.start.getTime() <= last.end.getTime()) {
      if (interval.end.getTime() > last.end.getTime()) last.end = interval.end;
    } else {
      merged.push({ ...interval });
    }
  }
  const months = merged.reduce(
    (total, interval) =>
      total + Math.max(0, (interval.end.getTime() - interval.start.getTime()) / 2_629_800_000),
    0,
  );
  return Math.round((months / 12) * 10) / 10;
}

function deriveSeniority(years: number, titles: string[], requested?: string): JobProfile["seniority"] {
  if (requested && requested !== "auto") {
    return requested as JobProfile["seniority"];
  }
  const blob = titles.join(" ").toLowerCase();
  if (/principal|staff|head|director|lead/.test(blob) || years >= 8) return "lead";
  if (/senior|sr\.?/.test(blob) || years >= 5) return "senior";
  if (years >= 2) return "mid";
  return "junior";
}

export function buildProfile(resumeText: string, prefs: JobPreferences): JobProfile {
  const p = heuristicProfile(resumeText);
  const domain = detectDomain(resumeText, p);
  const sectionHeading =
    /^(core skills|technical skills|professional summary|summary|experience|work experience|education|projects|certifications|contact)\b/i;
  const realExperience = p.experience.filter(
    (e) =>
      !sectionHeading.test(e.company.trim()) &&
      !sectionHeading.test(e.role.trim()) &&
      !/\b(pvt|ltd|limited|inc|corp|corporation|solutions|technologies)\b/i.test(
        e.role.trim(),
      ),
  );
  const yearsFromExperience = experienceYears(realExperience);
  const yearsFromText = (() => {
    const yearsMatch = resumeText.match(
      /(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+)?experience/i,
    );
    if (yearsMatch) return Number(yearsMatch[1]);
    const monthsMatch = resumeText.match(
      /(\d+)\s*(?:months?|mos?)\s+(?:of\s+)?(?:professional\s+)?experience/i,
    );
    if (monthsMatch) return Math.round((Number(monthsMatch[1]) / 12) * 10) / 10;
    return 0;
  })();
  const years = Math.round((yearsFromExperience || yearsFromText) * 10) / 10;
  const requestedRoles = prefs.roles
    .split(/[,;/]/)
    .map((r) => r.trim())
    .filter(Boolean);
  const experienceRoles = realExperience
    .map((e) => e.role.split(/[—–]/).pop()?.trim() || e.role)
    .filter(Boolean);
  const sectionWord =
    /^(summary|professional summary|profile|about|experience|work experience|education|skills|projects|certifications|contact)\b/i;
  const nonRoleLine =
    /^(resume|curriculum vitae|cv|address|contact|email|phone|mobile|linkedin|github|portfolio|name|location|personal details|declaration|references)\b/i;
  const addressLine =
    /^(vill|village|house|flat|street|road|district|tehsil|teh|post|po|pin|address|location)\b/i;
  const roleWord =
    /(manager|analyst|engineer|developer|specialist|consultant|lead|leader|assistant|supervisor|associate|executive|coordinator|officer|designer|architect|director|intern|trainee|scientist|accountant|recruiter|marketer|sales|operations|supply|procurement|logistics|finance|human resources|hr|technician|operator|clerk|driver|representative|agent|administrator|teacher|nurse|lawyer|legal|writer|editor|researcher)\b/i;
  const headlineRoles = resumeText
    .split("\n")
    .map((line) => line.trim())
    .slice(0, 12)
    .map((line) => line.split(/[|·—–]/)[0].trim())
    .filter(
      (line) =>
        line.length >= 3 &&
        line.length <= 70 &&
        !/@|https?:\/\/|www\.|\+?\d[\d\s().-]{7,}/i.test(line) &&
        !sectionWord.test(line) &&
        !nonRoleLine.test(line) &&
        !addressLine.test(line) &&
        !/^[•●▪‣\-–—]/.test(line) &&
        !/\d{3,}/.test(line) &&
        !/\b(pvt|ltd|limited|inc|corp|corporation|solutions|technologies)\b/i.test(line) &&
        roleWord.test(line) &&
        line !== p.identity.name,
    )
    .filter((line) => line.split(/\s+/).length <= 8)
    .slice(0, 3);
  const requestedAndReal = [
    ...(prefs.internshipsOnly ? ["internship", "intern", "trainee"] : []),
    ...requestedRoles,
    ...(domain === "general" ? [] : p.roles),
    ...experienceRoles,
    ...headlineRoles,
  ];
  const roles = [...new Set(requestedAndReal)].filter(Boolean).slice(0, 8);
  const genericHeadline = /^[\w+#./ ]+ \/ [\w+#./ ]+ engineer$/i.test(p.identity.headline);
  const headline =
    domain === "general"
      ? headlineRoles[0] || "Professional"
      : genericHeadline
        ? `${DOMAIN_LABELS[domain].replace(/ engineering$/, "")} engineer`
        : p.identity.headline;
  const titleName =
    p.identity.name === p.identity.name.toUpperCase()
      ? p.identity.name
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : p.identity.name;
  return {
    name: titleName,
    email:
      p.identity.email ||
      resumeText.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] ||
      "",
    headline,
    focus: domain,
    focusLabel: DOMAIN_LABELS[domain],
    location: prefs.location || p.identity.location || "Remote",
    skills: [...new Set([...p.skills.primary, ...p.skills.secondary])].slice(0, 24),
    roles,
    years,
    seniority: deriveSeniority(years, roles, prefs.seniority),
    summary: p.identity.summary.slice(0, 420),
  };
}

const SCAN_PREFS: JobPreferences = {
  roles: "",
  location: "",
  remoteOnly: false,
  includeWorldwide: true,
  seniority: "auto",
  keywords: "",
  internshipsOnly: false,
};

const ROLE_SUGGESTION_WORD =
  /(manager|analyst|engineer|developer|specialist|consultant|lead|associate|executive|coordinator|officer|designer|architect|director|intern|trainee|scientist|accountant|recruiter|marketer|marketing|sales|operations|supply|procurement|logistics|finance|human resources|hr|teacher|nurse|lawyer|legal|writer|editor|researcher|technician|supervisor|assistant|administrator|banker|auditor|compliance|quality|production|maintenance|pharmacist|doctor|professor|trainer|chef|hospitality|customer service|support|devops|sre|platform|security|network|frontend|backend|fullstack|full-stack|qa|operator|co-?ordinator|co-?ordinate)\b/i;

const ROLE_FAMILIES: Array<{
  test: RegExp;
  primary: string;
  variants: string[];
}> = [
  {
    test: /\b(?:devops|sre|site reliability|infrastructure|kubernetes|docker|terraform)\b/i,
    primary: "DevOps",
    variants: ["DevOps Engineer", "Cloud Engineer", "Platform Engineer", "Site Reliability Engineer"],
  },
  {
    test: /\b(?:cloud|aws|azure|gcp|platform engineer)\b/i,
    primary: "Cloud Engineer",
    variants: ["DevOps", "Platform Engineer", "Cloud Support Engineer", "Infrastructure Engineer"],
  },
  {
    test: /\b(?:system engineer|system admin|it support|desktop support|application support|technical support)\b/i,
    primary: "System Engineer",
    variants: ["IT Support Engineer", "Application Support Engineer", "Cloud Engineer", "DevOps"],
  },
  {
    test: /\b(?:frontend|front-end|react|angular|vue|ui developer)\b/i,
    primary: "Frontend Engineer",
    variants: ["React Developer", "UI Developer", "Full Stack Developer", "Software Engineer"],
  },
  {
    test: /\b(?:backend|back-end|api developer|node|java|python|golang)\b/i,
    primary: "Backend Engineer",
    variants: ["Software Engineer", "API Developer", "Full Stack Developer", "Application Developer"],
  },
  {
    test: /\b(?:fullstack|full-stack|full stack)\b/i,
    primary: "Full Stack Developer",
    variants: ["Frontend Engineer", "Backend Engineer", "Software Engineer", "Application Developer"],
  },
  {
    test: /\b(?:qa|quality assurance|test engineer|sdet|automation test)\b/i,
    primary: "QA Engineer",
    variants: ["Test Engineer", "Automation Tester", "SDET", "QA Analyst"],
  },
  {
    test: /\b(?:security|cyber|soc|penetration|iam)\b/i,
    primary: "Security Engineer",
    variants: ["Cybersecurity Analyst", "SOC Analyst", "Cloud Security Engineer", "Security Analyst"],
  },
  {
    test: /\b(?:data engineer|data analyst|analytics|business intelligence|\bbi\b|sql)\b/i,
    primary: "Data Analyst",
    variants: ["Data Engineer", "Analytics Engineer", "Business Intelligence Analyst", "Reporting Analyst"],
  },
  {
    test: /\b(?:machine learning|\bml\b|\bai\b|artificial intelligence|data scien|genai|llm)\b/i,
    primary: "AI/ML Engineer",
    variants: ["Machine Learning Engineer", "Data Scientist", "GenAI Engineer", "AI Engineer"],
  },
  {
    test: /\b(?:software engineer|software developer|application developer|programmer)\b/i,
    primary: "Software Engineer",
    variants: ["Software Developer", "Backend Engineer", "Full Stack Developer", "Application Developer"],
  },
  {
    test: /\b(?:developer|programmer)\b/i,
    primary: "Software Engineer",
    variants: ["Software Developer", "Application Developer", "Backend Engineer", "Frontend Engineer"],
  },
  {
    test: /\b(?:data entry|back office|mis)\b/i,
    primary: "Data Entry Operator",
    variants: ["MIS Executive", "Back Office Executive", "Operations Executive", "Reporting Analyst"],
  },
  {
    test: /\b(?:product manager|product owner|product analyst|\bproduct\b)\b/i,
    primary: "Product Manager",
    variants: ["Product Owner", "Product Analyst", "Associate Product Manager", "Product Executive"],
  },
  {
    test: /\b(?:project manager|program manager|delivery manager|scrum master|project coordinator)\b/i,
    primary: "Project Manager",
    variants: ["Program Manager", "Delivery Manager", "Scrum Master", "Project Coordinator"],
  },
  {
    test: /\b(?:designer|ux|ui\/ux|user experience)\b/i,
    primary: "Product Designer",
    variants: ["UX Designer", "UI Designer", "UX Researcher", "Visual Designer"],
  },
  {
    test: /\b(?:sales|account executive|business development)\b/i,
    primary: "Sales",
    variants: ["Sales Executive", "Account Executive", "Business Development Executive", "Sales Manager"],
  },
  {
    test: /\b(?:marketing|growth|seo|content)\b/i,
    primary: "Marketing",
    variants: ["Marketing Executive", "Digital Marketing Specialist", "Growth Marketer", "Content Strategist"],
  },
  {
    test: /\b(?:procurement|purchase|vendor management|sourcing)\b/i,
    primary: "Procurement",
    variants: ["Procurement Analyst", "Supply Chain Executive", "Vendor Management Analyst", "Sourcing Specialist"],
  },
  {
    test: /\b(?:supply chain|logistics|warehouse|last mile|delivery operations|sorting|pickup|pick-up|dispatch)\b/i,
    primary: "Supply Chain",
    variants: ["Supply Chain Executive", "Procurement Analyst", "Logistics Coordinator", "Operations Executive"],
  },
  {
    test: /\b(?:team leader|team lead|supervisor|shift)\b/i,
    primary: "Team Leader",
    variants: ["Operations Executive", "Shift Supervisor", "Process Associate", "Last Mile Operations"],
  },
  {
    test: /\b(?:operations|process associate)\b/i,
    primary: "Operations",
    variants: ["Operations Executive", "Operations Manager", "Team Leader", "Process Associate", "Last Mile Operations"],
  },
  {
    test: /\b(?:finance|account|audit|tax)\b/i,
    primary: "Finance",
    variants: ["Finance Analyst", "Accountant", "Audit Associate", "Financial Analyst"],
  },
  {
    test: /\b(?:human resources|recruit|talent|hr)\b/i,
    primary: "HR",
    variants: ["HR Executive", "Recruiter", "Talent Acquisition Specialist", "HR Generalist"],
  },
  {
    test: /\b(?:customer support|customer success|support engineer|service desk)\b/i,
    primary: "Customer Support",
    variants: ["Customer Support Executive", "Customer Success Associate", "Support Engineer", "Service Desk Analyst"],
  },
  {
    test: /\b(?:teacher|tutor|professor|trainer)\b/i,
    primary: "Teacher",
    variants: ["Tutor", "Trainer", "Academic Coordinator", "Education Counselor"],
  },
  {
    test: /\b(?:nurse|doctor|pharmac|health|clinical)\b/i,
    primary: "Healthcare",
    variants: ["Staff Nurse", "Healthcare Associate", "Pharmacist", "Clinical Coordinator"],
  },
  {
    test: /\b(?:analyst)\b/i,
    primary: "Analyst",
    variants: ["Business Analyst", "Data Analyst", "Operations Analyst", "Reporting Analyst"],
  },
];

const ROLE_LEVEL_SUFFIX =
  /\b(?:manager|head|director|supervisor|intern|trainee|junior|assistant|team leader|team lead|lead)\b/i;

const ROLE_LOCATION_SUFFIX =
  /\s+(?:bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|chennai|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh|new york|san francisco|seattle|austin|boston|london|toronto|vancouver|sydney|melbourne|singapore|dubai)\b.*$/i;

function cleanSuggestedRole(value: string): string {
  return value
    .replace(/^[•●▪‣\-–—\s]+/, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\bgen(?:erative)?[ -]?ai\b/gi, "AI")
    .replace(/\bco-?ordinate\b/gi, "Coordinator")
    .replace(/\b\d{1,2}\s*[/.-]\s*\d{1,2}(?:\s*[/.-]\s*\d{2,4})?\b/g, " ")
    .replace(/\b\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]?/g, " ")
    .replace(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s*\d{2,4}.*$/i,
      "",
    )
    .replace(/\b(?:19|20)\d{2}\b.*$/, "")
    .replace(ROLE_LOCATION_SUFFIX, "")
    .replace(/\s+/g, " ")
    .replace(/^[\/.,;:\-–—\s]+|[\/.,;:\-–—\s]+$/g, "")
    .trim();
}

function roleCandidate(value: string): string | null {
  const role = cleanSuggestedRole(value);
  if (!role || role.length < 3 || role.length > 60) return null;
  if (role.split(/\s+/).length > 5) return null;
  if (role.includes(",") || role.includes("|")) return null;
  if (/@|https?:\/\/|www\.|\d{5,}/i.test(role)) return null;
  if (/\b\d{1,2}\s*[\/.-]\s*\d{1,2}\b/.test(role)) return null;
  if (/\b(?:19|20)\d{2}\b/.test(role)) return null;
  if (/^[a-z]/.test(role) && !/^(?:iOS|eCommerce|mHealth|eLearning)\b/.test(role)) {
    return null;
  }
  if (
    /^(?:smooth|ensuring|managed|managing|assisted|supporting|supported|helped|helping|responsible|improving|adept|skilled|committed|results|strong|excellent|proven|knowledge|ability|using|with|and|for|the|daily|weekly|monthly|various|multiple)\b/i.test(
      role,
    )
  ) {
    return null;
  }
  if (/\b(?:with|years?|experience|responsibilities|skills?|present|current)\b/i.test(role)) {
    return null;
  }
  if (/^(professional|problem solver|team player|resume|curriculum vitae)$/i.test(role)) {
    return null;
  }
  if (/\bmanagement$/i.test(role)) return null;
  if (/\boperations$/i.test(role) && role.split(/\s+/).length > 1) return null;
  if (/\b(?:pvt|ltd|limited|inc|corp|corporation|solutions|technologies)\b$/i.test(role)) {
    return null;
  }
  if (!ROLE_SUGGESTION_WORD.test(role)) return null;
  return role;
}

function splitRoleLine(line: string): string[] {
  const cleaned = line.replace(/^[•●▪‣\-–—\s]+/, "").trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s+(?:[|·—–]|[-–—])\s+|\s*\|\s*|\s*·\s*|\s+(?:at|@)\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : [cleaned];
}

function skillBasedRoles(profile: JobProfile): string[] {
  if (profile.focus === "general") return [];
  const text = profile.skills.join(" ").toLowerCase();
  const roles: string[] = [];
  const add = (role: string) => {
    if (!roles.some((entry) => entry.toLowerCase() === role.toLowerCase())) {
      roles.push(role);
    }
  };
  if (/\b(?:ai|machine learning|\bml\b|llm|langchain|langgraph|rag|generative|prompt)\b/i.test(text)) {
    add("AI Engineer");
  }
  if (/\b(?:aws|azure|gcp|cloud|terraform)\b/i.test(text)) {
    add("Cloud Engineer");
  }
  if (/\bpython\b/i.test(text)) {
    add("Python Developer");
  }
  if (/\b(?:docker|kubernetes|terraform|ci\/cd|jenkins|ansible)\b/i.test(text)) {
    add("DevOps Engineer");
  }
  if (/\b(?:react|next\.js|typescript|javascript|vue|angular)\b/i.test(text)) {
    add("Frontend Developer");
  }
  if (/\b(?:node|java|golang|\.net|django|flask|fastapi|spring)\b/i.test(text)) {
    add("Backend Developer");
  }
  if (/\b(?:sql|pandas|spark|airflow|dbt|snowflake|bigquery)\b/i.test(text)) {
    add("Data Analyst");
  }
  return roles.slice(0, 4);
}

function roleSuggestions(profile: JobProfile, resumeText: string): string[] {
  const seen = new Set<string>();
  const lineRoles = new Set<string>();
  const candidates: string[] = [];
  const add = (value: string, fromLine = false) => {
    const role = roleCandidate(value);
    if (!role) return;
    const key = role.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (fromLine) lineRoles.add(key);
    candidates.push(role);
  };

  // Read role-like lines first, especially headline and experience lines.
  for (const line of resumeText.split("\n")) {
    const rolePart = splitRoleLine(line).find((part) => roleCandidate(part));
    if (rolePart) add(rolePart, true);
  }
  for (const raw of [profile.headline, ...profile.roles]) add(String(raw || ""));

  // Prefer titles extracted from resume lines, then expand each into related
  // role types (for example, "DevOps Manager" -> "DevOps").
  const text = resumeText.toLowerCase();
  const grounded = candidates.filter(
    (role) => lineRoles.has(role.toLowerCase()) || text.includes(role.toLowerCase()),
  );
  const fallback = candidates.filter((role) => !grounded.includes(role));
  const ordered = grounded.length >= 2 ? grounded : [...grounded, ...fallback];

  const out: string[] = [];
  const outSeen = new Set<string>();
  const addOut = (value: string) => {
    const role = value.trim();
    if (!role) return;
    const key = role.toLowerCase();
    if (outSeen.has(key)) return;
    outSeen.add(key);
    out.push(role);
  };

  // Keep one grounded/normalized role per experience entry first, so real
  // roles are not crowded out by variants.
  for (const role of ordered) {
    const family = ROLE_FAMILIES.find((item) => item.test.test(role));
    addOut(family && ROLE_LEVEL_SUFFIX.test(role) ? family.primary : role);
    if (out.length >= 6) break;
  }

  // Then fill the remaining slots with related role types.
  for (const role of ordered) {
    const family = ROLE_FAMILIES.find((item) => item.test.test(role));
    if (!family) continue;
    addOut(family.primary);
    for (const variant of family.variants) addOut(variant);
    if (out.length >= 6) break;
  }

  // If the resume is sparse, still offer a few families found near the top.
  if (out.length < 3) {
    const head = resumeText.split("\n").slice(0, 20).join(" ");
    for (const family of ROLE_FAMILIES) {
      if (!family.test.test(head)) continue;
      addOut(family.primary);
      for (const variant of family.variants) addOut(variant);
      if (out.length >= 6) break;
    }
  }

  return out.slice(0, 6);
}

const roleScanCache = new Map<string, { expires: number; value: ResumeRoleScan }>();
const ROLE_SCAN_TTL = 30 * 60 * 1000;
const LINKEDIN_ROLE_SCRIPT = path.resolve("server/linkedin_roles.py");
const LINKEDIN_ROLE_TTL = 6 * 60 * 60 * 1000;
const linkedInRoleCache = new Map<string, { expires: number; value: string[] }>();

async function fetchLinkedInRoleTitles(
  queries: string[],
  location: string,
): Promise<string[]> {
  if (process.env.LINKEDIN_ROLE_SCRAPE === "false") return [];
  if (!queries.length) return [];
  const key = crypto
    .createHash("sha1")
    .update(`${queries.join("|")}|${location}`)
    .digest("hex");
  const cached = linkedInRoleCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  if (!fs.existsSync(LINKEDIN_ROLE_SCRIPT) || !fs.existsSync(NAUKRI_PYTHON)) return [];

  const { stdout } = await execFileAsync(
    NAUKRI_PYTHON,
    [
      LINKEDIN_ROLE_SCRIPT,
      "--queries",
      ...queries.slice(0, 2),
      "--location",
      location || "India",
      "--limit",
      "24",
    ],
    {
      cwd: process.cwd(),
      timeout: 90_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, HOME: process.env.HOME || process.cwd() },
    },
  );
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .reverse()
    .find((entry) => entry.startsWith("JSON|"));
  if (!line) return [];
  const parsed = JSON.parse(line.slice(5));
  const titles = Array.isArray(parsed)
    ? parsed.map((value) => String(value)).filter(Boolean)
    : [];
  linkedInRoleCache.set(key, {
    expires: Date.now() + LINKEDIN_ROLE_TTL,
    value: titles,
  });
  return titles;
}

function linkedInSearchLocation(value: string): string {
  const input = String(value || "").trim();
  if (
    /\b(?:india|delhi|noida|gurgaon|gurugram|bengaluru|bangalore|hyderabad|pune|mumbai|chennai|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh|united states|usa|new york|san francisco|seattle|austin|boston|london|uk|canada|toronto|vancouver|australia|sydney|melbourne|singapore|dubai|uae)\b/i.test(input)
  ) {
    return input;
  }
  return "India";
}

function linkedInRoleSuggestions(titles: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const role = value.trim();
    if (!role) return;
    const key = role.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(role);
  };
  for (const title of titles) {
    const role = roleCandidate(title);
    if (!role) continue;
    const family = ROLE_FAMILIES.find((item) => item.test.test(role));
    if (family) {
      add(family.primary);
      for (const variant of family.variants.slice(0, 2)) add(variant);
    } else {
      add(role);
    }
    if (out.length >= 8) break;
  }
  return out;
}

function mergeRoleSuggestions(primary: string[], secondary: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...primary, ...secondary]) {
    const role = roleCandidate(String(raw || ""));
    if (!role) continue;
    const key = role.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(role);
    if (out.length >= 8) break;
  }
  return out;
}

async function llmRoleSuggestions(
  resumeText: string,
  profile: JobProfile,
  heuristicRoles: string[],
): Promise<string[]> {
  if (!hasLlm()) return [];
  const key = process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || "";
  if (!key) return [];
  const model =
    process.env.ROLE_SUGGESTION_MODEL ||
    process.env.LLM_MODEL ||
    "openai/gpt-4o-mini";
  const base = (
    process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");
  const prompt = [
    "You are a senior recruiter and career strategist.",
    "Read the resume below and return 6 to 8 realistic job titles this person should target now.",
    "Rules:",
    "- Use only evidence from the resume: experience, skills, projects and education.",
    "- Prefer broad job-board role families over exact past management titles.",
    '- Example: "DevOps Manager" -> "DevOps", "DevOps Engineer", "Cloud Engineer", "Platform Engineer", "Site Reliability Engineer".',
    '- Example: "Assistant Team Leader" -> "Team Leader", "Operations Executive", "Shift Supervisor", "Logistics Coordinator".',
    "- Include roles close to the current experience and adjacent roles they can realistically move into.",
    "- Non-technical resumes must get non-technical roles; do not force software/IT roles.",
    "- No dates, company names, locations, degrees, skills lists, sentences or invented seniority.",
    "- Each role must be 1 to 5 words. No duplicates.",
    '- Return strict JSON only: {"roles":["Role One","Role Two"]}',
    "",
    `Detected profile: ${profile.headline}; focus=${profile.focusLabel}; years=${profile.years}; seniority=${profile.seniority}.`,
    `Heuristic candidates (may be noisy): ${heuristicRoles.join(", ") || "none"}.`,
    "",
    "Resume:",
    resumeText.slice(0, 14_000),
  ].join("\n");

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "HTTP-Referer": PUBLIC_URL,
      "X-Title": "Portfolio Studio Role Suggestions",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 500,
      messages: [
        {
          role: "system",
          content:
            "You return only valid JSON. Never invent experience. Prefer realistic, searchable job titles over exact past designations.",
        },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 180);
    throw new Error(`OpenRouter ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const raw = data.choices?.[0]?.message?.content;
  const text = Array.isArray(raw)
    ? raw
        .map((part) =>
          typeof part === "string"
            ? part
            : String((part as { text?: string })?.text || ""),
        )
        .join("")
    : String(raw || "");
  const json = text.match(/\{[\s\S]*\}/)?.[0] || text.match(/\[[\s\S]*\]/)?.[0] || text;
  const parsed = JSON.parse(json) as { roles?: unknown[] } | unknown[];
  const roles = Array.isArray(parsed) ? parsed : parsed.roles;
  if (!Array.isArray(roles)) throw new Error("Model returned no roles array");
  return roles.map(String);
}

export async function scanResume(resumeText: string): Promise<ResumeRoleScan> {
  const cacheKey = crypto.createHash("sha1").update(resumeText).digest("hex");
  const cached = roleScanCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.value;

  const profile = buildProfile(resumeText, SCAN_PREFS);
  const heuristicRoles = roleSuggestions(profile, resumeText);
  let llmRoles: string[] = [];
  try {
    llmRoles = await llmRoleSuggestions(resumeText, profile, heuristicRoles);
    if (llmRoles.length) {
      console.log(
        `[roles] OpenRouter suggested ${llmRoles.length} roles · heuristic ${heuristicRoles.length}`,
      );
    }
  } catch (error) {
    console.warn("[roles] OpenRouter suggestion failed:", (error as Error).message);
  }

  let linkedInRoles: string[] = [];
  try {
    const seeds = [...new Set([...llmRoles, ...heuristicRoles])].slice(0, 2);
    if (seeds.length) {
      const titles = await fetchLinkedInRoleTitles(
        seeds,
        linkedInSearchLocation(profile.location),
      );
      linkedInRoles = linkedInRoleSuggestions(titles);
      if (linkedInRoles.length) {
        console.log(
          `[roles] LinkedIn sampled ${titles.length} public titles · ${linkedInRoles.length} role families`,
        );
      }
    }
  } catch (error) {
    console.warn("[roles] LinkedIn role sampling failed:", (error as Error).message);
  }

  const value: ResumeRoleScan = {
    name: profile.name,
    headline: profile.headline,
    location: profile.location,
    focusLabel: profile.focusLabel,
    years: profile.years,
    seniority: profile.seniority,
    roles: mergeRoleSuggestions(
      skillBasedRoles(profile),
      mergeRoleSuggestions(
        llmRoles.slice(0, linkedInRoles.length ? 5 : 8),
        [...linkedInRoles, ...heuristicRoles],
      ),
    ),
  };
  roleScanCache.set(cacheKey, { expires: Date.now() + ROLE_SCAN_TTL, value });
  if (roleScanCache.size > 40) {
    const oldest = [...roleScanCache.entries()].sort((a, b) => a[1].expires - b[1].expires)[0];
    if (oldest) roleScanCache.delete(oldest[0]);
  }
  return value;
}

const INDIA_RE =
  /india|pune|mumbai|bengaluru|bangalore|hyderabad|chennai|delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh|maharashtra|remote \(india\)/i;
const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const US_RE =
  new RegExp(`\\busa\\b|\\bunited states\\b|\\bu\\.s\\.\\b|\\bus only\\b|\\bus\\b|new york|san francisco|seattle|austin|boston|chicago|los angeles|california|texas|washington|,\\s*(?:${US_STATES})\\b`, "i");
const UK_RE = /\buk\b|united kingdom|london|manchester|edinburgh|england|scotland|wales|northern ireland/i;
const CANADA_RE = /canada|toronto|vancouver|montreal|ontario|quebec/i;
const EUROPE_RE =
  /europe|emea|germany|deutschland|berlin|munich|france|paris|spain|madrid|netherlands|amsterdam|poland|portugal|italy|ireland|dublin|sweden|denmark|norway|finland|switzerland|austria|belgium|czech|romania|ukraine|estonia|latvia|lithuania|albania|andorra|bosnia|bulgaria|croatia|cyprus|georgia|gibraltar|greece|hungary|iceland|isle of man|jersey|kosovo|liechtenstein|luxembourg|malta|moldova|monaco|montenegro|north macedonia|san marino|serbia|slovakia|slovenia|svalbard|aland|\bcet\b/i;
const AUSTRALIA_RE = /australia|sydney|melbourne|brisbane|perth/i;
const LATAM_RE = /latam|latin america|brazil|mexico|argentina|colombia|chile|peru/i;
const SINGAPORE_RE = /singapore/i;
const UAE_RE = /uae|united arab emirates|dubai|abu dhabi/i;
const WORLDWIDE_RE = /worldwide|anywhere(?: in the world)?|global|remote(?: only)?\b/i;

function requestedRegion(location: string): string | null {
  const value = location.toLowerCase();
  if (!value || /^remote$/i.test(value.trim())) return null;
  if (INDIA_RE.test(value)) return "india";
  if (US_RE.test(value)) return "us";
  if (UK_RE.test(value)) return "uk";
  if (CANADA_RE.test(value)) return "canada";
  if (AUSTRALIA_RE.test(value)) return "australia";
  if (EUROPE_RE.test(value)) return "europe";
  if (LATAM_RE.test(value)) return "latam";
  if (SINGAPORE_RE.test(value)) return "singapore";
  if (UAE_RE.test(value)) return "uae";
  return null;
}

const REGION_PATTERNS: Record<string, RegExp> = {
  india: INDIA_RE,
  us: US_RE,
  uk: UK_RE,
  canada: CANADA_RE,
  europe: EUROPE_RE,
  australia: AUSTRALIA_RE,
  latam: LATAM_RE,
  singapore: SINGAPORE_RE,
  uae: UAE_RE,
};

function parseExperienceText(text: string): { min: number | null; max: number | null } {
  const value = String(text || "").toLowerCase();
  if (/fresher|entry[ -]?level|recent grad|new grad|graduate/.test(value)) {
    return { min: 0, max: 1 };
  }
  const range = value.match(/(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:\+)?\s*(?:yrs?|years?)/i);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const plus = value.match(/(\d+)\s*\+\s*(?:yrs?|years?)/i);
  if (plus) return { min: Number(plus[1]), max: null };
  const single = value.match(/(\d+)\s*(?:yrs?|years?)/i);
  if (single) return { min: Number(single[1]), max: null };
  return { min: null, max: null };
}

function experienceRange(job: Job): { min: number | null; max: number | null } {
  if (job.experienceMin !== undefined && job.experienceMin !== null) {
    return { min: job.experienceMin, max: job.experienceMax ?? null };
  }
  return parseExperienceText(
    `${job.experience || ""} ${job.title || ""} ${job.description || ""}`,
  );
}

function providerLevel(value: unknown): Job["level"] {
  const v = String(value || "").toLowerCase().trim();
  if (!v) return undefined;
  if (/intern|entry|junior|associate|graduate|trainee|fresher/.test(v)) return "junior";
  if (/principal|staff|lead|head|director|manager|executive|c[_ -]?level|chief|\bvp\b/.test(v)) return "lead";
  if (/senior|sr\.?\b/.test(v)) return "senior";
  if (/mid/.test(v)) return "mid";
  return undefined;
}

function jobLevel(job: Job): "junior" | "mid" | "senior" | "lead" | "unknown" {
  if (job.level) return job.level;
  const title = job.title.toLowerCase();
  if (/intern|trainee|graduate|junior|entry[ -]level/.test(title)) return "junior";
  if (/principal|staff|lead|head|director|\bvp\b|chief|architect|manager/.test(title)) return "lead";
  if (/senior|sr\.?/.test(title)) return "senior";
  const exp = experienceRange(job);
  if (exp.min !== null) {
    if (exp.min <= 2) return "junior";
    if (exp.min <= 5) return "mid";
    if (exp.min <= 8) return "senior";
    return "lead";
  }
  return "unknown";
}

function seniorityEligible(job: Job, profile: JobProfile, prefs: JobPreferences): boolean {
  const wanted = prefs.seniority === "auto" ? profile.seniority : prefs.seniority;
  const level = jobLevel(job);
  const exp = experienceRange(job);
  const title = job.title.toLowerCase();
  const highTitle = /senior|lead|principal|staff|architect|manager|director|head|\bvp\b|chief/.test(title);

  // Non-technical careers often use "Manager" for mid-level roles. Do not
  // apply the engineering IC seniority ladder to them.
  if (profile.focus === "general") {
    if (wanted === "junior") {
      if (highTitle) return false;
      if (exp.min !== null && exp.min > 2) return false;
      if (exp.max !== null && exp.max > 2) return false;
      if (exp.max === null && exp.min !== null && exp.min >= 2) return false;
      if (exp.min === null && exp.max === null) {
        if (
          !/junior|entry[ -]?level|graduate|fresher|intern|trainee|engineer\s*(?:i|1)\b|0\s*[-–to]\s*2\s*(?:years?|yrs?)/i.test(
            `${job.title} ${job.description}`,
          )
        ) {
          return false;
        }
      }
      return true;
    }
    if (wanted === "mid" && /principal|staff|director|head|\bvp\b|chief/.test(title)) return false;
    if (wanted === "senior" && /intern|trainee|graduate|junior/.test(title)) return false;
    if (exp.min !== null && exp.min > Math.max(8, (Number(profile.years) || 0) + 6)) return false;
    return true;
  }

  if (wanted === "junior") {
    if (level === "mid" || level === "senior" || level === "lead") return false;
    if (highTitle) return false;
    // Junior searches are hard-capped at 0–2 years of required experience.
    if (exp.min !== null && exp.min > 2) return false;
    if (exp.max !== null && exp.max > 2) return false;
    // Any open-ended range ("1+", "2+") can exceed 2 years.
    if (exp.max === null && exp.min !== null && exp.min >= 2) return false;
    if (exp.min === null && exp.max === null) {
      if (/mid[ -]?level/i.test(`${job.title} ${job.description}`)) return false;
      if (/\b(?:ii|iii|iv)\b|\b(?:engineer|developer|analyst)\s*(?:2|3|4)\b/i.test(title)) {
        return false;
      }
      if (
        !/junior|entry[ -]?level|graduate|fresher|intern|trainee|engineer\s*(?:i|1)\b|0\s*[-–to]\s*2\s*(?:years?|yrs?)/i.test(
          `${job.title} ${job.description}`,
        )
      ) {
        return false;
      }
    }
    return true;
  }
  if (wanted === "mid") {
    if (level === "lead") return false;
    if (exp.min !== null && exp.min > 5) return false;
    if (/principal|staff|architect|manager|director|head|\bvp\b|chief/.test(title)) return false;
    return true;
  }
  if (wanted === "senior") {
    if (level === "junior") return false;
    if (exp.min !== null && exp.min < 3) return false;
    if (/intern|trainee|graduate|junior/.test(title)) return false;
    return true;
  }
  // lead
  if (level === "junior" || level === "mid") return false;
  if (exp.min !== null && exp.min < 5) return false;
  if (level === "unknown" && !highTitle) return false;
  return true;
}

function jobLocationText(job: Job): string {
  return `${job.title} ${job.location} ${(job.locationRestrictions || []).join(" ")}`;
}

function locationEligible(job: Job, prefs: JobPreferences, profileLocation: string): boolean {
  const requested = requestedRegion(prefs.location || profileLocation);
  if (!requested) return true;
  const loc = jobLocationText(job);
  if (REGION_PATTERNS[requested]?.test(loc)) return true;
  if (requested === "india" && INDIA_RE.test(loc)) return true;

  const otherRegions = Object.entries(REGION_PATTERNS)
    .filter(([key]) => key !== requested)
    .some(([, pattern]) => pattern.test(loc));
  if (otherRegions) return false;

  if (requested === "india" && /\basia\b|\bapac\b/i.test(loc)) {
    return prefs.includeWorldwide;
  }
  if (WORLDWIDE_RE.test(loc)) return prefs.includeWorldwide;
  // Unknown locations must not leak into a country-specific search.
  return false;
}

export function scoreJob(
  job: Job,
  profile: JobProfile,
  prefs: JobPreferences,
  resumeText: string,
  extraSkills: string[] = [],
): MatchedJob | null {
  const blob = normalize(
    `${job.title} ${job.company} ${job.tags.join(" ")} ${job.description}`,
  );
  const title = normalize(job.title);
  // Extra skills are user-confirmed, used for scoring/gaps only. They are not
  // added to matchedSkills, resume text, cover letters or ATS output.
  const extras = [...new Set(extraSkills.map((s) => s.trim()).filter(Boolean))];
  const focusTerms = DOMAIN_SEARCH[profile.focus as Domain] || [];
  const GENERIC_TITLE_WORDS = new Set([
    "engineer", "developer", "specialist", "senior", "junior", "lead", "architect",
    "manager", "consultant", "analyst", "the", "and", "for", "with", "product",
    "software", "systems", "solutions",
    // Level/eligibility words are not role signals; seniority is scored separately.
    "intern", "internship", "trainee", "apprentice", "fresher", "freshers",
    "graduate", "entry", "support", "customer",
  ]);
  const roleTerms = profile.roles
    .flatMap((r) => r.toLowerCase().split(/\s+/))
    .filter(
      (t) =>
        (t.length > 2 || t === "ai" || t === "ml" || t === "qa") &&
        !GENERIC_TITLE_WORDS.has(t),
    );

  const matchedSkills = profile.skills.filter((s) => hasTerm(blob, s)).slice(0, 8);
  const extraMatched = extras.filter((s) => hasTerm(blob, s));
  const skillHits = matchedSkills.length + extraMatched.length;
  const focusHits = focusTerms.filter((t) => hasTerm(blob, t));
  const skillTitleHits = profile.skills.filter((skill) => hasTerm(title, skill));
  const titleHits = [...new Set([...focusTerms, ...roleTerms, ...skillTitleHits])].filter(
    (t) => hasTerm(title, t),
  );

  if (!skillHits && !focusHits.length && !titleHits.length) return null;
  if (profile.focus === "general" && titleHits.length === 0 && skillHits < 3) {
    return null;
  }
  if (titleHits.length === 0 && skillHits < 2) return null;

  // Non-technical profiles should never receive software/IT engineering roles,
  // even when a generic skill like "Operations" or "SQL" appears in the title.
  if (
    profile.focus === "general" &&
    /\b(software|backend|back-end|frontend|front-end|full[- ]stack|cloud|devops|sre|site reliability|developer|program engineer|it services|data engineer|machine learning|ml engineer|ai engineer|platform engineer|security engineer|technical program manager)\b/i.test(
      job.title,
    )
  ) {
    return null;
  }

  // A technical search should not surface civil/mechanical/finance/support roles
  // just because a generic word (fresher, intern, support) appeared in the title.
  const TECHNICAL_FOCUS = new Set([
    "cloud", "backend", "frontend", "fullstack", "data", "ai", "mobile", "security",
  ]);
  const OFF_DOMAIN_TITLE =
    /civil|mechanical|electrical|electronics|chemical|structural|hvac|plumbing|fire fighting|accounting|accounts payable|banking|banker|bank |voice process|customer (support|service)|back office|data entry|telecaller|pharmac|clinical|regulatory affair/i;
  if (
    TECHNICAL_FOCUS.has(profile.focus) &&
    titleHits.length === 0 &&
    OFF_DOMAIN_TITLE.test(job.title)
  ) {
    return null;
  }
  if (
    /sales|account executive|customer success|recruiter|talent acquisition|nurse|driver|warehouse/i.test(
      job.title,
    ) &&
    !/sales|account|recruit/i.test(prefs.roles)
  ) {
    return null;
  }
  if (/unpaid|commission only|equity only/i.test(`${job.title} ${job.description}`)) return null;

  if (prefs.remoteOnly && !job.remote && !/remote|worldwide|anywhere/i.test(job.location)) {
    return null;
  }
  if (!locationEligible(job, prefs, profile.location)) return null;
  if (!seniorityEligible(job, profile, prefs)) return null;
  if (
    prefs.internshipsOnly &&
    !/intern(?:ship)?|trainee|apprentice|graduate|fresher/i.test(job.title)
  ) {
    return null;
  }

  const age = daysAgo(job.postedAt);
  if (age !== null && age > MAX_AGE_DAYS) return null;

  // Drop obviously stale hiring drives ("Off Campus Drive 2023") even when the
  // provider does not return a posted date.
  const titleYear = job.title.match(/\b(20\d{2})\b/);
  if (
    titleYear &&
    Number(titleYear[1]) <= new Date().getUTCFullYear() - 2 &&
    /drive|hiring|walk-?in|opening|vacancy|recruit|off campus|batch/i.test(job.title)
  ) {
    return null;
  }

  let score = 28;
  score += Math.min(32, skillHits * 4);
  score += Math.min(24, titleHits.length * 8);
  score += Math.min(10, focusHits.length * 2);
  if (job.remote) score += 4;
  const effectiveLocation = prefs.location || profile.location;
  const requested = requestedRegion(effectiveLocation);
  const locationBlob = normalize(jobLocationText(job));
  if (requested && locationBlob.includes(normalize(effectiveLocation.split(",")[0].trim()))) {
    score += 12;
  } else if (requested && REGION_PATTERNS[requested]?.test(jobLocationText(job))) {
    score += 8;
  } else if (requested && WORLDWIDE_RE.test(jobLocationText(job))) {
    score += 2;
  }
  const jobTitle = job.title.toLowerCase();
  const wanted = prefs.seniority === "auto" ? profile.seniority : prefs.seniority;
  if (wanted === "senior" && /senior|staff|lead|principal/.test(jobTitle)) score += 6;
  if (wanted === "lead" && /lead|staff|principal|head/.test(jobTitle)) score += 6;
  if (wanted === "mid" && /junior|intern|graduate/.test(jobTitle)) score -= 8;
  if (wanted !== "junior" && /intern|graduate/.test(jobTitle)) score -= 12;
  if (profile.years < 8 && /staff|principal|head of|director/i.test(jobTitle)) score -= 12;
  if (
    /manager|director|head of|vp /i.test(jobTitle) &&
    !/manager|lead|head|director|vp/i.test(prefs.roles)
  ) {
    score -= 15;
  }
  if (age !== null) {
    if (age <= 1) score += 10;
    else if (age <= 3) score += 8;
    else if (age <= 7) score += 4;
    else if (age > 14) score -= 8;
  } else {
    // Unknown dates are kept but ranked slightly below confirmed-fresh roles.
    score -= 2;
  }

  const match = Math.max(30, Math.min(99, Math.round(score)));
  const missing = TECH_TERMS.filter(
    (term) =>
      hasTerm(blob, term) &&
      !profile.skills.some((s) => s.toLowerCase() === term.toLowerCase()) &&
      !extras.some((s) => s.toLowerCase() === term.toLowerCase()) &&
      !hasTerm(normalize(resumeText), term),
  ).slice(0, 4);

  const reasons: string[] = [];
  if (matchedSkills.length) {
    reasons.push(`Matches your ${matchedSkills.slice(0, 3).join(", ")}`);
  }
  if (titleHits.length) {
    reasons.push(`Title aligns with ${profile.focusLabel.toLowerCase()}`);
  }
  if (job.remote) reasons.push("Remote role");
  if (age !== null && age <= 7) reasons.push(`Posted ${age === 0 ? "today" : `${age}d ago`}`);
  if (reasons.length < 2 && focusHits.length) {
    reasons.push(`Mentions ${focusHits.slice(0, 3).join(", ")}`);
  }

  return {
    ...job,
    match,
    matchedSkills: matchedSkills.slice(0, 6),
    missing,
    reasons: reasons.slice(0, 3),
  };
}

const jobRankCache = new Map<
  string,
  { expires: number; value: Map<string, { score: number; reasons: string[] }> }
>();
const JOB_RANK_TTL = 30 * 60 * 1000;

async function llmRankJobs(
  resumeText: string,
  profile: JobProfile,
  prefs: JobPreferences,
  jobs: MatchedJob[],
): Promise<Map<string, { score: number; reasons: string[] }> | null> {
  if (!hasLlm() || !jobs.length) return null;
  const key = crypto
    .createHash("sha1")
    .update(
      `${resumeText.slice(0, 20_000)}|${prefs.seniority}|${jobs.map((job) => job.id).join(",")}`,
    )
    .digest("hex");
  const cached = jobRankCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const apiKey = process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || "";
  if (!apiKey) return null;
  const model =
    process.env.JOB_RERANK_MODEL ||
    process.env.LLM_MODEL ||
    "openai/gpt-4o-mini";
  const base = (
    process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1"
  ).replace(/\/$/, "");
  const wanted = prefs.seniority === "auto" ? profile.seniority : prefs.seniority;
  const candidates = jobs.map((job) => ({
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    remote: job.remote,
    source: job.source,
    postedAt: job.postedAt,
    heuristicScore: job.match,
    matchedSkills: job.matchedSkills,
    description: job.description.slice(0, 900),
  }));
  const prompt = [
    "You are a strict recruiter ranking jobs for one candidate.",
    "Score each job from 0 to 100 for fit against the resume evidence.",
    "Calibration: 80–100 strong fit; 65–79 good fit; 45–64 plausible stretch; below 45 poor fit.",
    "Rules:",
    "- Judge only from the resume and the job fields provided.",
    "- Do not reward skills or experience the resume does not show.",
    "- Do not penalize missing nice-to-have tools when the core role and skills match.",
    "- Be fair to early-career candidates with relevant projects.",
    "- Prefer titles and responsibilities that match the candidate's actual work.",
    "- Respect location and remote preference.",
    `- Target seniority is ${wanted}.`,
    wanted === "junior"
      ? "- Junior search: jobs requiring more than 2 years must score 20 or lower."
      : "",
    "- reasons must be 1–3 short, specific phrases.",
    '- Return strict JSON only: {"rankings":[{"id":"job id","score":0,"reasons":["..."]}]}',
    "",
    `Candidate: ${profile.headline}; ${profile.years} years; focus=${profile.focusLabel}; location=${prefs.location || profile.location}.`,
    `Resume evidence:\n${resumeText.slice(0, 12_000)}`,
    "",
    `Jobs:\n${JSON.stringify(candidates)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": PUBLIC_URL,
      "X-Title": "Portfolio Studio Job Ranking",
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      max_tokens: 1200,
      messages: [
        {
          role: "system",
          content:
            "You are a strict job-fit ranker. Return valid JSON only. Never invent resume evidence.",
        },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 180);
    throw new Error(`OpenRouter ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const raw = data.choices?.[0]?.message?.content;
  const text = Array.isArray(raw)
    ? raw
        .map((part) =>
          typeof part === "string"
            ? part
            : String((part as { text?: string })?.text || ""),
        )
        .join("")
    : String(raw || "");
  const json = text.match(/\{[\s\S]*\}/)?.[0] || text;
  const parsed = JSON.parse(json) as {
    rankings?: Array<{ id?: unknown; score?: unknown; reasons?: unknown }>;
  };
  const byId = new Map<string, { score: number; reasons: string[] }>();
  for (const entry of parsed.rankings || []) {
    const id = String(entry.id || "");
    const score = Number(entry.score);
    if (!id || !Number.isFinite(score)) continue;
    byId.set(id, {
      score: Math.max(0, Math.min(100, Math.round(score))),
      reasons: Array.isArray(entry.reasons)
        ? entry.reasons.map(String).filter(Boolean).slice(0, 3)
        : [],
    });
  }
  if (!byId.size) throw new Error("Model returned no rankings");
  jobRankCache.set(key, { expires: Date.now() + JOB_RANK_TTL, value: byId });
  if (jobRankCache.size > 30) {
    const oldest = [...jobRankCache.entries()].sort((a, b) => a[1].expires - b[1].expires)[0];
    if (oldest) jobRankCache.delete(oldest[0]);
  }
  return byId;
}

export async function searchJobs(
  resumeText: string,
  prefsInput: Partial<JobPreferences>,
  options: {
    owner?: string;
    includeSeen?: boolean;
    onSource?: (status: JobSourceStatus) => void;
  } = {},
): Promise<JobSearchResult & { run: JobRun }> {
  const started = Date.now();
  const prefs: JobPreferences = {
    roles: String(prefsInput.roles || "").slice(0, 200),
    location: String(prefsInput.location || "").slice(0, 120),
    remoteOnly: prefsInput.remoteOnly === true,
    includeWorldwide: prefsInput.includeWorldwide !== false,
    seniority: (prefsInput.seniority as JobPreferences["seniority"]) || "auto",
    keywords: String(prefsInput.keywords || "").slice(0, 300),
    internshipsOnly: prefsInput.internshipsOnly === true,
  };
  const profile = buildProfile(resumeText, prefs);
  const extraSkills = options.owner ? await listSkills(options.owner) : [];
  const seenKeys =
    options.owner && !options.includeSeen
      ? await loadSeenKeys(options.owner)
      : null;

  const results = await Promise.all(
    PROVIDERS.map(async (provider) => {
      try {
        const jobs = await provider.fetch(profile, prefs);
        const status: JobSourceStatus = {
          source: provider.source,
          label: provider.label,
          count: jobs.length,
          ok: true,
        };
        options.onSource?.(status);
        return { provider, jobs, status };
      } catch (error) {
        const status: JobSourceStatus = {
          source: provider.source,
          label: provider.label,
          count: 0,
          ok: false,
          error: String((error as Error)?.message || error).slice(0, 240),
        };
        options.onSource?.(status);
        return { provider, jobs: [] as Job[], status };
      }
    }),
  );

  const sourceStatuses: JobSourceStatus[] = [];
  const all: Job[] = [];
  for (const result of results) {
    sourceStatuses.push(result.status);
    all.push(...result.jobs);
  }

  // Browser search runs after all MCP/API providers have finished, so it can
  // fill gaps without slowing down the primary sources. Browser and SERP are
  // reported separately so it is obvious which path returned the jobs.
  if (process.env.LINKEDIN_ENABLED !== "false") {
    const startedLinkedIn = Date.now();
    try {
      const jobs = await fetchLinkedInBrowser(profile, prefs);
      const status: JobSourceStatus = {
        source: "linkedin-browser",
        label: "LinkedIn Browser",
        count: jobs.length,
        ok: true,
      };
      sourceStatuses.push(status);
      options.onSource?.(status);
      all.push(...jobs);
      console.log(
        `[jobs] LinkedIn browser pass · ${jobs.length} jobs · ${Date.now() - startedLinkedIn}ms`,
      );
    } catch (error) {
      const status: JobSourceStatus = {
        source: "linkedin-browser",
        label: "LinkedIn Browser",
        count: 0,
        ok: false,
        error: String((error as Error).message || error).slice(0, 240),
      };
      sourceStatuses.push(status);
      options.onSource?.(status);
    }

    try {
      const jobs = await fetchLinkedInSerp(profile, prefs);
      const status: JobSourceStatus = {
        source: "linkedin",
        label: "LinkedIn SERP",
        count: jobs.length,
        ok: true,
      };
      sourceStatuses.push(status);
      options.onSource?.(status);
      all.push(...jobs);
    } catch (error) {
      const status: JobSourceStatus = {
        source: "linkedin",
        label: "LinkedIn SERP",
        count: 0,
        ok: false,
        error: String((error as Error).message || error).slice(0, 240),
      };
      sourceStatuses.push(status);
      options.onSource?.(status);
    }
  }

  const scanned = all.length;
  const seen = new Set<string>();
  const scored: MatchedJob[] = [];
  for (const job of all) {
    const key = `${normalize(job.company)}|${normalize(job.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const match = scoreJob(job, profile, prefs, resumeText, extraSkills);
    if (match) scored.push(match);
  }

  scored.sort((a, b) => {
    if (b.match !== a.match) return b.match - a.match;
    return (b.postedAt || "").localeCompare(a.postedAt || "");
  });

  let llmRanked = false;
  if (scored.length) {
    try {
      const rankings = await llmRankJobs(
        resumeText,
        profile,
        prefs,
        scored.slice(0, 15),
      );
      if (rankings?.size) {
        for (const job of scored.slice(0, 15)) {
          const ranked = rankings.get(job.id);
          if (!ranked) continue;
          const blended = Math.round(job.match * 0.5 + ranked.score * 0.5);
          job.match = Math.max(30, Math.min(99, Math.max(job.match, blended)));
          job.reasons = [
            ...new Set([...ranked.reasons, ...job.reasons]),
          ].slice(0, 3);
        }
        scored.sort((a, b) => {
          if (b.match !== a.match) return b.match - a.match;
          return (b.postedAt || "").localeCompare(a.postedAt || "");
        });
        llmRanked = true;
        console.log(`[jobs] OpenRouter ranked top ${Math.min(15, scored.length)} roles`);
      }
    } catch (error) {
      console.warn("[jobs] OpenRouter ranking failed:", (error as Error).message);
    }
  }

  const byScore = (a: MatchedJob, b: MatchedJob) => {
    if (b.match !== a.match) return b.match - a.match;
    return (b.postedAt || "").localeCompare(a.postedAt || "");
  };

  const matchFloor = Math.min(90, Math.max(0, Number(process.env.JOB_MATCH_FLOOR || 48)));
  const shortlistLimit = Math.min(
    60,
    Math.max(10, Number(process.env.JOB_SHORTLIST_LIMIT || 40)),
  );

  const seenHidden = seenKeys
    ? scored.filter((j) => j.match >= matchFloor && seenKeys.has(seenKey(j))).length
    : 0;
  const pool = seenKeys
    ? scored.filter((j) => !seenKeys.has(seenKey(j)))
    : scored;

  let jobs = pool
    .filter((j) => j.match >= matchFloor)
    .slice()
    .sort(byScore)
    .slice(0, shortlistLimit);
  if (jobs.length < 8) {
    jobs = pool.slice().sort(byScore).slice(0, 12);
  }

  // LinkedIn results only expose short SERP snippets, so they rarely outrank
  // sources with full descriptions. Reserve a few slots so LinkedIn roles are
  // never silently dropped from the shortlist.
  const linkedinQuota = Math.min(
    15,
    Math.max(0, Number(process.env.LINKEDIN_SHORTLIST_QUOTA ?? 10) || 0),
  );
  if (linkedinQuota > 0) {
    const linkedin = pool
      .filter(
        (j) =>
          (j.source === "linkedin" || j.source === "linkedin-browser") &&
          j.match >= matchFloor,
      )
      .sort(byScore)
      .slice(0, linkedinQuota);
    if (linkedin.length) {
      const linkedinIds = new Set(linkedin.map((j) => j.id));
      const others = jobs
        .filter((j) => !linkedinIds.has(j.id))
        .slice(0, Math.max(0, shortlistLimit - linkedin.length));
      jobs = [...linkedin, ...others].sort(byScore);
    }
  }

  if (options.owner && jobs.length) {
    try {
      await markJobsSeen(options.owner, jobs);
    } catch (err) {
      console.warn("[jobs] could not persist seen jobs:", (err as Error).message);
    }
  }

  const result: JobSearchResult & { run: JobRun } = {
    runId: "",
    createdAt: new Date().toISOString(),
    profile,
    preferences: prefs,
    jobs,
    sources: sourceStatuses,
    scanned,
    seenHidden,
    llmRanked,
    durationMs: Date.now() - started,
    run: {
      id: "",
      createdAt: new Date().toISOString(),
      resumeText,
      profile,
      preferences: prefs,
      jobs,
      sources: sourceStatuses,
      scanned,
      durationMs: Date.now() - started,
    },
  };
  return result;
}

/* ------------------------------------------------------------------ */
/*  Cover letter                                                      */
/* ------------------------------------------------------------------ */

const COVER_SYSTEM = `You write a concise, specific cover letter for a job application.

EVIDENCE RULES — NON-NEGOTIABLE
- Use only facts explicitly present in the candidate's resume.
- Never invent employers, dates, metrics, skills, certifications, compliance standards or achievements.
- The job description describes what the employer wants. It is NOT evidence about the candidate. Never turn a requirement into a claim about the candidate.
- Do not mention a technology, compliance standard or tool unless it appears in the resume. If the role asks for something the candidate does not have, leave it out entirely.
- The candidate has exactly the stated years of experience. Do not round up or invent a different number.
- No clichés ("passionate", "excited", "dynamic", "perfect fit", "leverage", "proven track record").
- 120–170 words. Address the hiring team. Make the relevance obvious in the first two sentences.
- Mention the portfolio link naturally once.
- Plain text only.

Return JSON only: {"coverLetter": "full letter"}`;

function fallbackCover(profile: JobProfile, job: Job, resumeText: string): { coverLetter: string; highlights: string[] } {
  const skills = profile.skills.slice(0, 3).join(", ");
  const letter = `Dear Hiring Team,

I am applying for the ${job.title} role at ${job.company}. ${profile.summary}

My recent work has focused on ${skills}. The role's emphasis on ${job.tags.slice(0, 3).join(", ") || "building reliable systems"} lines up with the problems I have been solving, and I would bring the same practical approach to your team.

You can see selected work and more detail at ${PUBLIC_URL}. I would welcome a conversation about where I can help.

Best regards,
${profile.name}`;
  return {
    coverLetter: letter,
    highlights: [
      skills ? `Hands-on with ${skills}` : "Relevant hands-on experience",
      `Focused on ${profile.focusLabel.toLowerCase()}`,
      "Portfolio and detailed work history available",
    ],
  };
}

function forbiddenClaims(job: MatchedJob, resumeText: string): string[] {
  const blob = normalize(`${job.title} ${job.tags.join(" ")} ${job.description}`);
  const resume = normalize(resumeText);
  return TECH_TERMS.filter((term) => hasTerm(blob, term) && !hasTerm(resume, term));
}

function sanitizeCover(
  letter: string,
  forbidden: string[],
  years: number,
  name: string,
): string {
  const paragraphs = letter.split(/\n{2,}/);
  const kept = paragraphs
    .map((paragraph) =>
      paragraph
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => {
          if (forbidden.some((term) => hasTerm(normalize(sentence), term))) return false;
          const yearMatches = [...sentence.matchAll(/\b(\d{1,2})\s+years?\b/gi)];
          if (yearMatches.some((match) => Number(match[1]) !== Math.round(years))) return false;
          return true;
        })
        .join(" ")
        .trim(),
    )
    .filter(Boolean);
  let output = kept.join("\n\n").trim();
  if (!/^dear\b/i.test(output)) output = `Dear Hiring Team,\n\n${output}`;
  if (!/(sincerely|best regards|kind regards|regards)[,\s]/i.test(output)) {
    output += `\n\nBest regards,\n${name}`;
  }
  return output.replace(/\n{3,}/g, "\n\n").trim();
}

function safeHighlights(profile: JobProfile, job: MatchedJob): string[] {
  const highlights: string[] = [];
  if (profile.years > 0) {
    const label = profile.years < 1 ? "Under 1 year" : `${profile.years} years`;
    highlights.push(`${label} in ${profile.focusLabel.toLowerCase()}`);
  }
  if (job.matchedSkills.length) {
    highlights.push(`Relevant work with ${job.matchedSkills.slice(0, 3).join(", ")}`);
  }
  highlights.push("Full work history and portfolio included");
  return highlights.slice(0, 3);
}

export async function generateCoverLetter(
  run: JobRun,
  job: MatchedJob,
): Promise<{ coverLetter: string; highlights: string[] }> {
  if (!hasLlm()) return fallbackCover(run.profile, job, run.resumeText);

  const forbidden = forbiddenClaims(job, run.resumeText);
  const yearsLabel =
    run.profile.years < 1 ? "under 1 year" : `${run.profile.years} years`;
  const human = `CANDIDATE: ${run.profile.name}
Headline: ${run.profile.headline}
Location: ${run.profile.location}
Experience: ${yearsLabel}
Specialisation: ${run.profile.focusLabel}
Portfolio: ${PUBLIC_URL}

RESUME (facts only):
<resume>
${run.resumeText.slice(0, 18_000)}
</resume>

JOB:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Description:
<job>
${job.description.slice(0, 9000)}
</job>

FORBIDDEN — the resume has no evidence for these, so never mention them:
${forbidden.length ? forbidden.join(", ") : "none"}

Write the cover letter now. Use only true evidence from the resume. Reference 1-2 concrete achievements only if they are relevant. Do not claim any of the forbidden items.`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const model = chatModel(attempt === 0 ? 0.4 : 0.2);
      const res = await model.invoke([
        new SystemMessage(COVER_SYSTEM),
        new HumanMessage(
          attempt === 0 ? human : `${human}\n\nReturn only the JSON object.`,
        ),
      ]);
      const content =
        typeof res.content === "string"
          ? res.content
          : Array.isArray(res.content)
            ? res.content.map((c: any) => (typeof c === "string" ? c : c.text || "")).join("")
            : String(res.content);
      const start = content.indexOf("{");
      const end = content.lastIndexOf("}");
      if (start === -1 || end === -1) throw new Error("No JSON");
      const parsed = JSON.parse(content.slice(start, end + 1));
      const coverLetter = String(parsed.coverLetter || "").trim();
      if (coverLetter.length < 120) throw new Error("Cover letter too short");
      const cleaned = sanitizeCover(coverLetter, forbidden, run.profile.years, run.profile.name);
      if (cleaned.length < 420) throw new Error("Cover letter had unsupported claims");
      return { coverLetter: cleaned, highlights: safeHighlights(run.profile, job) };
    } catch (err) {
      console.warn(`[jobs] cover attempt ${attempt + 1} failed:`, (err as Error).message);
    }
  }
  return {
    ...fallbackCover(run.profile, job, run.resumeText),
    highlights: safeHighlights(run.profile, job),
  };
}

export { PUBLIC_URL };
