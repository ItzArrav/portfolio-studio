import { extractJdKeywords } from "./resume.js";

/**
 * GitHub profile → project recommendations.
 * Public repos only; ranking is local and deterministic (no LLM).
 */

const API = "https://api.github.com";
const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map<string, { expires: number; repos: GithubRepo[] }>();

type GithubRepo = {
  id: number;
  name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  pushed_at: string;
  fork: boolean;
  archived: boolean;
  size: number;
};

export type GithubProject = {
  name: string;
  url: string;
  description: string;
  language: string;
  topics: string[];
  stars: number;
  updatedAt: string;
  score: number;
  reason: string;
  suggestedTech: string[];
  suggestedBullets: string[];
  best: boolean;
};

export class GithubError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "GithubError";
    this.status = status;
  }
}

export function normalizeGithubProfile(input: string): {
  username: string;
  profileUrl: string;
} | null {
  const raw = input.trim();
  if (!raw) return null;

  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (!/(^|\.)github\.com$/i.test(url.hostname)) return null;
      candidate = url.pathname.split("/").filter(Boolean)[0] || "";
    } catch {
      return null;
    }
  } else {
    candidate = raw.replace(/^@/, "").split(/[/?#]/)[0];
  }

  const username = candidate.trim();
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(username)) return null;
  return {
    username,
    profileUrl: `https://github.com/${username}`,
  };
}

async function fetchRepos(username: string): Promise<GithubRepo[]> {
  const cached = cache.get(username.toLowerCase());
  if (cached && cached.expires > Date.now()) return cached.repos;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "PortfolioJobs/1.0",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  let res: Response;
  try {
    res = await fetch(
      `${API}/users/${encodeURIComponent(username)}/repos?per_page=100&sort=pushed&type=owner`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
  } catch {
    throw new GithubError("Could not reach GitHub. Try again.", 502);
  }

  if (res.status === 404) {
    throw new GithubError("GitHub profile not found.", 404);
  }
  if (res.status === 403 || res.status === 429) {
    throw new GithubError(
      "GitHub rate limit reached. Try again later, or set GITHUB_TOKEN on the server.",
      429,
    );
  }
  if (!res.ok) {
    throw new GithubError(`GitHub returned ${res.status}.`, 502);
  }

  const data = (await res.json()) as GithubRepo[];
  const repos = Array.isArray(data)
    ? data.filter(
        (repo) => !repo.fork && !repo.archived && repo.name && repo.size > 0,
      )
    : [];
  cache.set(username.toLowerCase(), {
    expires: Date.now() + CACHE_TTL,
    repos,
  });
  return repos;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function recommendGithubProjects(
  profileInput: string,
  jobDescription = "",
  targetRole = "",
): Promise<{ username: string; profileUrl: string; projects: GithubProject[] }> {
  const profile = normalizeGithubProfile(profileInput);
  if (!profile) {
    throw new GithubError(
      "Enter a GitHub profile URL or username, e.g. github.com/you.",
      400,
    );
  }

  const repos = await fetchRepos(profile.username);
  const keywords = extractJdKeywords(jobDescription || "");
  const roleTerms = (targetRole || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2);
  const terms = unique([...keywords, ...roleTerms]);

  const ranked = repos
    .map((repo) => {
      const topics = Array.isArray(repo.topics) ? repo.topics : [];
      const text = [
        repo.name,
        repo.description || "",
        repo.language || "",
        topics.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      const matched = terms.filter((term) => text.includes(term.toLowerCase()));
      const uniqueMatched = unique(matched).slice(0, 5);
      const ageDays =
        (Date.now() - new Date(repo.pushed_at).getTime()) / 86_400_000;

      let score = uniqueMatched.length * 10;
      if (
        repo.language &&
        keywords.some(
          (term) => term.toLowerCase() === repo.language!.toLowerCase(),
        )
      ) {
        score += 4;
      }
      score += Math.min(6, Math.log2(1 + repo.stargazers_count) * 2);
      if (ageDays <= 30) score += 6;
      else if (ageDays <= 90) score += 3;
      else if (ageDays > 365) score -= 4;
      if (repo.homepage) score += 2;
      if (repo.description) score += 2;
      if (topics.length) score += 1;
      if (!repo.description && !topics.length) score -= 5;

      const suggestedTech = unique([
        repo.language || "",
        ...topics,
        ...uniqueMatched,
      ]).slice(0, 6);

      const suggestedBullets: string[] = [];
      if (repo.description) {
        suggestedBullets.push(repo.description.trim().slice(0, 240));
      } else {
        suggestedBullets.push(
          `Public ${repo.language ? `${repo.language} ` : ""}project on GitHub.`,
        );
      }
      if (repo.stargazers_count >= 10) {
        suggestedBullets.push(
          `Public repository with ${repo.stargazers_count} GitHub stars.`,
        );
      }

      const reason = uniqueMatched.length
        ? `Matches ${uniqueMatched.slice(0, 3).join(", ")}`
        : ageDays <= 90
          ? "Recently updated"
          : repo.language
            ? repo.language
            : "Public repo";

      return {
        name: repo.name,
        url: repo.html_url,
        description: repo.description || "",
        language: repo.language || "",
        topics,
        stars: repo.stargazers_count,
        updatedAt: repo.pushed_at,
        score,
        reason,
        suggestedTech,
        suggestedBullets,
        best: false,
      } satisfies GithubProject;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((project, index) => ({ ...project, best: index === 0 }));

  return {
    username: profile.username,
    profileUrl: profile.profileUrl,
    projects: ranked,
  };
}
