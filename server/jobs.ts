import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { promisify } from "node:util";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { chatModel, detectDomain, hasLlm, heuristicProfile } from "./rag.js";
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
      detail = String(parsed?.error || parsed?.message || parsed?.detail || raw).slice(0, 200);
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

async function fetchJooble(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.JOOBLE_API_KEY;
  if (!key) return [];
  const keywords = [
    prefs.roles.split(/[,;/]/)[0] || profile.roles[0] || profile.focusLabel,
    prefs.keywords,
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 160);
  const location = (prefs.location || profile.location || "India").slice(0, 120);
  const cacheKey = `jooble:${keywords.toLowerCase()}:${location.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  const res = await fetch(`https://jooble.org/api/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA },
    body: JSON.stringify({ keywords, location, page: "1" }),
    signal: AbortSignal.timeout(16_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const data = await res.json();
  const jobs: Job[] = (data.jobs || []).map((j: any) => ({
    id: jobId(j.link),
    title: j.title || "",
    company: j.company || "",
    location: locationLabel(j.location || location),
    remote: /remote/i.test(`${j.location} ${j.description}`),
    salary: j.salary || "",
    description: stripHtml(String(j.description || "")).slice(0, 6000),
    url: j.link || "",
    source: "jooble" as const,
    sourceLabel: "Jooble",
    sourceUrl: "https://jooble.org",
    postedAt: dateIso(j.updated),
    tags: [j.source].filter(Boolean).slice(0, 5),
    locationRestrictions: [j.location || location],
  })).filter((j: Job) => j.title && j.url);
  cache.set(cacheKey, { expires: Date.now() + 10 * 60 * 1000, data: jobs });
  return jobs;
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
  const roles = prefs.internshipsOnly
    ? ["internship", "intern", "trainee"]
    : [role];
  if (
    !prefs.internshipsOnly &&
    effectiveSeniority === "junior" &&
    !/fresher|trainee|graduate|intern/i.test(role)
  ) {
    roles.push(`${role} fresher`);
  }

  const cacheKey = `naukri:${roles.join("|").toLowerCase()}:${locations.join("|").toLowerCase()}`;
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
      ...locations,
      "--days",
      effectiveSeniority === "junior" ? "30" : "14",
      "--max-pages",
      "1",
      "--json",
    ],
    {
      cwd: NAUKRI_DIR,
      timeout: 100_000,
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
    `[naukri] ${roles.join(" / ")} | ${locations.join(", ")} | ${Array.isArray(raw) ? raw.length : 0} raw jobs`,
  );
  const jobs: Job[] = (Array.isArray(raw) ? raw : [])
    .map((j: any) => {
      const loc = String(j.location || locations[0]).slice(0, 120);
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
    "software engineer"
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
  if (prefs.seniority === "junior") body.job_seniority_or = ["junior", "mid_level"];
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
  if (prefs.seniority === "junior") body.experience = ["Entry", "Junior", "Mid"];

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

const MANTIKS_BASE = "https://dashboard.mantiks.io/api/v2";

async function mantiksLocations(
  query: string,
  key: string,
  type: "city" | "country",
): Promise<any[]> {
  const cacheKey = `mantiks:loc:${type}:${query.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as any[];
  const res = await fetch(
    `${MANTIKS_BASE}/locations/search?query=${encodeURIComponent(query)}&type=${type}`,
    {
      headers: { "X-API-KEY": key, Accept: "application/json", "User-Agent": UA },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const data = await res.json();
  cache.set(cacheKey, { expires: Date.now() + 24 * 60 * 60 * 1000, data });
  return data;
}

async function fetchMantiks(profile: JobProfile, prefs: JobPreferences): Promise<Job[]> {
  const key = process.env.MANTIKS_API_KEY;
  if (!key) return [];
  const role = firstRole(profile, prefs);
  const location = (prefs.location || profile.location || "").trim();
  const requestedCities = location
    .split(",")
    .map((part) => part.replace(/\(.*?\)/g, "").trim())
    .filter(Boolean)
    .slice(0, 3);

  const locations: { id: string; radius: number }[] = [];
  try {
    for (const city of requestedCities) {
      const hits = await mantiksLocations(city, key, "city");
      const hit = hits.find((l) => l.type === "city") || hits[0];
      if (hit?.id && !locations.some((l) => l.id === String(hit.id))) {
        locations.push({ id: String(hit.id), radius: 50 });
      }
    }
    if (!locations.length) {
      const hits = await mantiksLocations(countryName(location), key, "country");
      const hit = hits.find((l) => l.type === "country") || hits[0];
      if (hit?.id) locations.push({ id: String(hit.id), radius: 300 });
    }
  } catch (error) {
    throw friendlyApiError("Mantiks", error);
  }
  if (!locations.length) return [];

  const jobConfig = {
    locations,
    job_title_query: null,
    job_title_include: [role],
    job_title_exclude: [],
    description_include: [],
    description_exclude: [],
    description_query: null,
    published_date_window_days: prefs.seniority === "junior" ? 30 : 15,
    volume: { gte: null, lte: null },
    is_reposting: false,
    workplace_modes: prefs.remoteOnly ? ["remote"] : null,
    contract_types_include: null,
    contract_types_exclude: null,
    work_time: null,
    department_ids: null,
    department_ids_excluded: null,
    active_for: null,
  };

  const cacheKey = `mantiks:${JSON.stringify(jobConfig)}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.data as Job[];

  let preview: any[];
  try {
    preview = await postJson(
      `${MANTIKS_BASE}/searches/preview`,
      {
        job: jobConfig,
        company: {
          size: { gte: null, lte: null },
          sectors: [],
          sectors_excluded: [],
          websites: [],
          websites_excluded: [],
          exclude_consulting_recruiting: true,
          enable_reverse_sourcing: false,
          reverse_sourcing_min_probability: 70,
        },
        people: {
          has_valid_email: false,
          allow_missing_people: false,
          persona_strategy: "best",
          phone: false,
          personas_ids: [],
        },
      },
      { "X-API-KEY": key },
      30_000,
    );
  } catch (error) {
    throw friendlyApiError("Mantiks", error);
  }

  const maxCompanies = Math.max(1, Number(process.env.MANTIKS_MAX_COMPANIES || 4));
  const companies = (Array.isArray(preview) ? preview : [])
    .filter((row: any) => row?.company?.id)
    .sort((a: any, b: any) => (b.matching_jobs || 0) - (a.matching_jobs || 0))
    .slice(0, maxCompanies);

  if (!companies.length) return [];

  const responses = await Promise.allSettled(
    companies.map((row: any) =>
      postJson(
        `${MANTIKS_BASE}/companies/${encodeURIComponent(row.company.id)}/jobs`,
        jobConfig,
        { "X-API-KEY": key },
        30_000,
      ).then((data) => ({ row, data })),
    ),
  );

  const jobs: Job[] = [];
  for (const result of responses) {
    if (result.status !== "fulfilled") continue;
    const { row, data } = result.value;
    for (const j of data.jobs || []) {
      if (!j?.job_title || !j?.job_url) continue;
      const loc = j.location
        ? [j.location.city, j.location.region, j.location.country].filter(Boolean).join(", ")
        : row.job?.location?.full_name || row.job?.location?.city || "";
      jobs.push({
        id: jobId(j.job_url || j.id),
        title: j.job_title || "",
        company: row.company?.name || "",
        location: locationLabel(loc),
        remote: j.workplace_mode === "remote" || Boolean(j.is_remote),
        salary: "",
        description: stripHtml(String(j.description || "")).slice(0, 6000),
        url: j.job_url,
        source: "mantiks" as const,
        sourceLabel: j.job_board ? `Mantiks · ${j.job_board}` : "Mantiks",
        sourceUrl: "https://mantiks.io",
        postedAt: dateIso(j.published_date),
        level: providerLevel(j.seniority_level),
        tags: [
          ...((j.tech_stack as string[]) || []).slice(0, 5),
          ...((j.contract_types as string[]) || []),
        ]
          .filter(Boolean)
          .slice(0, 8),
        experience: experienceLabel(j.experience_years_min, null),
        experienceMin: j.experience_years_min ?? null,
        experienceMax: null,
        locationRestrictions: loc ? [loc] : [],
      });
    }
  }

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
  const url = direct
    ? `https://api.openwebninja.com/jsearch/search-v2?query=${encodeURIComponent(query)}&country=${country}&page=1&num_pages=2&date_posted=all`
    : `https://jsearch.p.rapidapi.com/search-v2?query=${encodeURIComponent(query)}&country=${country}&page=1&num_pages=2&date_posted=all`;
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
  ...(process.env.HASDATA_API_KEY
    ? [{ source: "indeed" as const, label: "Indeed (HasData)", sourceUrl: "https://www.indeed.com", fetch: fetchIndeed }]
    : []),
  ...(process.env.JOOBLE_API_KEY
    ? [{ source: "jooble" as const, label: "Jooble", sourceUrl: "https://jooble.org", fetch: fetchJooble }]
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
  ...(process.env.THEIRSTACK_API_KEY
    ? [{ source: "theirstack" as const, label: "TheirStack", sourceUrl: "https://theirstack.com", fetch: fetchTheirStack }]
    : []),
  ...(process.env.MANTIKS_API_KEY
    ? [{ source: "mantiks" as const, label: "Mantiks", sourceUrl: "https://mantiks.io", fetch: fetchMantiks }]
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

function buildProfile(resumeText: string, prefs: JobPreferences): JobProfile {
  const p = heuristicProfile(resumeText);
  const domain = detectDomain(resumeText, p);
  const realExperience = p.experience.filter(
    (e) =>
      !/^(experience|education|projects|skills|certifications)$/i.test(e.company.trim()) &&
      !/^(experience|education|projects|skills|certifications)$/i.test(e.role.trim()),
  );
  const expYears = realExperience.flatMap((e) =>
    [...e.period.matchAll(/(?:19|20)\d{2}/g)].map((m) => Number(m[0])),
  );
  const yearsFromExperience = expYears.length
    ? new Date().getFullYear() - Math.min(...expYears)
    : 0;
  const yearsFromStats =
    Number(p.stats.find((s) => /year/i.test(s.label))?.value?.replace(/\D/g, "")) || 0;
  const yearsFromText = (() => {
    const yearsMatch = resumeText.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/i);
    if (yearsMatch) return Number(yearsMatch[1]);
    const monthsMatch = resumeText.match(/(\d+)\s*(?:months?|mos?)\b/i);
    if (monthsMatch) return Math.round((Number(monthsMatch[1]) / 12) * 10) / 10;
    return 0;
  })();
  const years = Math.round((yearsFromExperience || yearsFromStats || yearsFromText) * 10) / 10;
  const requestedRoles = prefs.roles
    .split(/[,;/]/)
    .map((r) => r.trim())
    .filter(Boolean);
  const experienceRoles = realExperience
    .map((e) => e.role.split(/[—–]/).pop()?.trim() || e.role)
    .filter(Boolean);
  const roles = [
    ...new Set([
      ...(prefs.internshipsOnly ? ["internship", "intern", "trainee"] : []),
      ...requestedRoles,
      ...p.roles,
      ...experienceRoles,
    ]),
  ]
    .filter(Boolean)
    .slice(0, 8);
  const genericHeadline = /^[\w+#./ ]+ \/ [\w+#./ ]+ engineer$/i.test(p.identity.headline);
  const headline = genericHeadline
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
  if (/fresher|entry[ -]level/.test(value)) return { min: 0, max: 1 };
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

  if (wanted === "junior") {
    if (level === "mid" || level === "senior" || level === "lead") return false;
    if (highTitle) return false;
    // A junior search is capped from the resume, not from the job board's wishlist.
    const years = Math.max(0, Number(profile.years) || 0);
    const minCap = Math.max(1, Math.ceil(years));
    const maxCap = Math.min(8, Math.max(3, Math.ceil(years) + 3));
    if (exp.min !== null && exp.min > minCap) return false;
    if (exp.max !== null && exp.max > maxCap) return false;
    if (exp.min === null && exp.max === null) {
      if (/mid[ -]?level/i.test(`${job.title} ${job.description}`)) return false;
      // No years and no source level: keep only titles that read entry-level.
      if (
        years < 2 &&
        !/junior|associate|entry|graduate|fresher|intern|trainee|engineer\s*(?:i|1)\b|analyst|assistant/.test(
          title,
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

function scoreJob(
  job: Job,
  profile: JobProfile,
  prefs: JobPreferences,
  resumeText: string,
): MatchedJob | null {
  const blob = normalize(
    `${job.title} ${job.company} ${job.tags.join(" ")} ${job.description}`,
  );
  const title = normalize(job.title);
  const skills = profile.skills.map((s) => s.toLowerCase());
  const focusTerms = DOMAIN_SEARCH[profile.focus as Domain] || [];
  const GENERIC_TITLE_WORDS = new Set([
    "engineer", "developer", "specialist", "senior", "junior", "lead", "architect",
    "manager", "consultant", "analyst", "the", "and", "for", "with", "product",
    "software", "systems", "solutions",
  ]);
  const roleTerms = profile.roles
    .flatMap((r) => r.toLowerCase().split(/\s+/))
    .filter(
      (t) =>
        (t.length > 2 || t === "ai" || t === "ml" || t === "qa") &&
        !GENERIC_TITLE_WORDS.has(t),
    );

  const matchedSkills = profile.skills.filter((s) => hasTerm(blob, s)).slice(0, 8);
  const focusHits = focusTerms.filter((t) => hasTerm(blob, t));
  const titleHits = [...new Set([...focusTerms, ...roleTerms])].filter((t) =>
    hasTerm(title, t),
  );

  if (!matchedSkills.length && !focusHits.length && !titleHits.length) return null;
  if (titleHits.length === 0 && matchedSkills.length < 2) return null;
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
  if (age !== null && age > 75) return null;

  let score = 28;
  score += Math.min(32, matchedSkills.length * 4);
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
  const wanted = profile.seniority;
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
  if (age !== null && age <= 7) score += 4;

  const match = Math.max(30, Math.min(99, Math.round(score)));
  const missing = TECH_TERMS.filter(
    (term) =>
      hasTerm(blob, term) &&
      !profile.skills.some((s) => s.toLowerCase() === term.toLowerCase()) &&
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

export async function searchJobs(
  resumeText: string,
  prefsInput: Partial<JobPreferences>,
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

  const results = await Promise.allSettled(
    PROVIDERS.map(async (provider) => {
      const jobs = await provider.fetch(profile, prefs);
      return { provider, jobs };
    }),
  );

  const sourceStatuses: JobSourceStatus[] = [];
  const all: Job[] = [];
  results.forEach((result, index) => {
    const provider = PROVIDERS[index];
    if (result.status === "fulfilled") {
      const jobs = result.value.jobs;
      sourceStatuses.push({
        source: provider.source,
        label: provider.label,
        count: jobs.length,
        ok: true,
      });
      all.push(...jobs);
    } else {
      sourceStatuses.push({
        source: provider.source,
        label: provider.label,
        count: 0,
        ok: false,
        error: String(result.reason?.message || result.reason).slice(0, 240),
      });
    }
  });

  const scanned = all.length;
  const seen = new Set<string>();
  const scored: MatchedJob[] = [];
  for (const job of all) {
    const key = `${normalize(job.company)}|${normalize(job.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const match = scoreJob(job, profile, prefs, resumeText);
    if (match) scored.push(match);
  }

  scored.sort((a, b) => {
    if (b.match !== a.match) return b.match - a.match;
    return (b.postedAt || "").localeCompare(a.postedAt || "");
  });

  let jobs = scored.filter((j) => j.match >= 48).slice(0, 30);
  if (jobs.length < 8) {
    jobs = scored.slice(0, 12);
  }

  const result: JobSearchResult & { run: JobRun } = {
    runId: "",
    createdAt: new Date().toISOString(),
    profile,
    preferences: prefs,
    jobs,
    sources: sourceStatuses,
    scanned,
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
