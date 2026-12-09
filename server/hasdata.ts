/**
 * Server-side HasData client.
 *
 * The API key is read from HASDATA_API_KEY and is only ever sent to
 * https://api.hasdata.com. Never import this module from browser code.
 */

const BASE_URL = "https://api.hasdata.com";
const SCRAPE_PATH = /^\/scrape\/[a-z0-9/-]+$/i;
const DEFAULT_TIMEOUT_MS = 90_000;

export class HasDataError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "HasDataError";
    this.status = status;
  }
}

export function hasHasData(): boolean {
  return Boolean(process.env.HASDATA_API_KEY?.trim());
}

function apiKey(): string {
  const key = process.env.HASDATA_API_KEY?.trim();
  if (!key) throw new HasDataError("HASDATA_API_KEY is not configured.", 503);
  return key;
}

type QueryValue = string | number | boolean | undefined | null;
type Query = Record<string, QueryValue>;

export type HasDataRequestOptions = {
  query?: Query;
  body?: unknown;
  timeoutMs?: number;
};

/**
 * Low-level request helper. `path` must be a HasData scrape path such as
 * "/scrape/web"; the base URL is fixed and cannot be overridden.
 */
export async function hasdataRequest<T = unknown>(
  method: "GET" | "POST",
  path: string,
  options: HasDataRequestOptions = {},
): Promise<T> {
  if (!SCRAPE_PATH.test(path)) {
    throw new HasDataError("Unsupported HasData endpoint.", 400);
  }

  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        "x-api-key": apiKey(),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });

    const raw = await res.text();
    let data: unknown = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = raw;
    }

    if (!res.ok) {
      let detail = "";
      if (data && typeof data === "object") {
        const record = data as Record<string, unknown>;
        const candidate = record.message ?? record.error ?? record.detail;
        detail =
          typeof candidate === "string"
            ? candidate
            : candidate
              ? JSON.stringify(candidate)
              : "";
      }
      throw new HasDataError(
        `HasData rejected the request (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        res.status,
      );
    }

    return data as T;
  } catch (err) {
    if (err instanceof HasDataError) throw err;
    if ((err as Error)?.name === "AbortError") {
      throw new HasDataError("HasData request timed out.", 504);
    }
    throw new HasDataError(`HasData request failed: ${(err as Error).message}`, 502);
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------------------------- Web scraping --------------------------------- */

export type ScrapeWebInput = {
  url: string;
  outputFormat?: string[];
  extractRules?: Record<string, string>;
  screenshot?: boolean;
  waitFor?: number | string;
};

export function scrapeWeb(input: ScrapeWebInput) {
  return hasdataRequest("POST", "/scrape/web", { body: input });
}

/* ---------------------------------- Structured data ------------------------------ */

export type GoogleSerpParams = {
  q: string;
  gl?: string;
  hl?: string;
  domain?: string;
  start?: number;
  num?: number;
  device?: string;
  tbs?: string;
};

export function googleSerp(params: GoogleSerpParams) {
  return hasdataRequest("GET", "/scrape/google/serp", { query: params });
}

export type GoogleMapsParams = {
  q: string;
  ll?: string;
};

export function googleMapsSearch(params: GoogleMapsParams) {
  return hasdataRequest("GET", "/scrape/google-maps/search", { query: params });
}

export type AmazonSearchParams = {
  q: string;
  domain?: string;
  page?: number;
};

export function amazonSearch(params: AmazonSearchParams) {
  return hasdataRequest("GET", "/scrape/amazon/search", { query: params });
}

export type AmazonProductParams = {
  asin: string;
  otherSellers?: boolean;
};

export function amazonProduct(params: AmazonProductParams) {
  return hasdataRequest("GET", "/scrape/amazon/product", { query: params });
}

export type ZillowListingParams = {
  keyword: string;
  type?: string;
};

export function zillowListing(params: ZillowListingParams) {
  return hasdataRequest("GET", "/scrape/zillow/listing", { query: params });
}

export type ZillowPropertyParams = {
  url: string;
};

export function zillowProperty(params: ZillowPropertyParams) {
  return hasdataRequest("GET", "/scrape/zillow/property", { query: params });
}
