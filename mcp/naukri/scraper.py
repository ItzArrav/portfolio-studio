import asyncio
import argparse
import csv
import json
import re
from pathlib import Path
from urllib.parse import quote
from playwright.async_api import async_playwright

BASE_DIR = Path(__file__).resolve().parent
OUT_DIR = BASE_DIR / "naukri"
OUT_DIR.mkdir(exist_ok=True)

CSV_FILE = OUT_DIR / "naukri_filtered_jobs.csv"

DEFAULT_ROLES = [
    "GenAI Engineer",
    "AI ML Engineer",
    "LLM Engineer",
    "Machine Learning Engineer",
    "RAG Engineer",
]

DEFAULT_LOCATIONS = [
    "Pune",
    "Bangalore",
    "Hyderabad",
    "Noida",
    "Gurgaon",
    "Remote",
]

AI_TERMS = [
    "ai",
    "genai",
    "generative ai",
    "machine learning",
    "ml",
    "llm",
    "large language model",
    "rag",
    "retrieval augmented generation",
    "deep learning",
    "nlp",
    "artificial intelligence",
]

EXCLUDED = [
    "program manager",
    "project manager",
    "business analyst",
    "data analyst",
    "financial analyst",
    "sales",
    "marketing",
    "recruiter",
    "human resource",
    "accountant",
]


def clean(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()


def parse_days(text):
    text = clean(text).lower()

    if not text:
        return None

    if "just now" in text or "few hours" in text or "today" in text:
        return 0

    if "yesterday" in text:
        return 1

    match = re.search(r"(\d+)\s*\+?\s*day", text)
    if match:
        return int(match.group(1))

    match = re.search(r"(\d+)\s*\+?\s*week", text)
    if match:
        return int(match.group(1)) * 7

    match = re.search(r"(\d+)\s*\+?\s*month", text)
    if match:
        return int(match.group(1)) * 30

    match = re.search(r"(\d+)\s*\+?\s*year", text)
    if match:
        return int(match.group(1)) * 365

    return None


def parse_experience_range(text):
    """
    Extract experience range from job text.
    
    Examples:
    "4-9 Yrs" → (4, 9)
    "5 Yrs" → (5, 5)
    "3-6 Years" → (3, 6)
    """
    text = clean(text).lower()

    if not text:
        return None, None

    # Range: "4-9 yrs", "3 - 6 years", "3 to 6 years"
    match = re.search(
        r"(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:yrs?|years?)?",
        text,
    )

    if match:
        return float(match.group(1)), float(match.group(2))

    # Single: "5 yrs", "5 years"
    match = re.search(
        r"(\d+(?:\.\d+)?)\s*(?:yrs?|years?)",
        text,
    )

    if match:
        value = float(match.group(1))
        return value, value

    return None, None


def matches_experience(job, min_exp, max_exp):
    """
    Strict experience filter.
    
    Job is included ONLY IF job's minimum required 
    experience is within user's range.
    """
    if min_exp is None and max_exp is None:
        return True

    job_min, job_max = parse_experience_range(
        job.get("experience", "")
    )

    # If job doesn't specify experience, exclude it
    if job_min is None:
        return False

    user_max = max_exp if max_exp is not None else 100

    # Strict rule:
    # Job's minimum requirement must NOT exceed user's maximum
    if job_min > user_max:
        return False

    return True


def is_matching_job(job, days, min_exp=None, max_exp=None):
    title = clean(job.get("title", "")).lower()

    if not title:
        return False

    if any(x in title for x in EXCLUDED):
        return False

    text = (
        job.get("title", "")
        + " "
        + job.get("description", "")
        + " "
        + job.get("skills", "")
    ).lower()

    # The search is already scoped to the requested role. Do not require
    # AI-specific terms; this scraper is also used for cloud, data and design roles.
    _ = text

    posted = parse_days(job.get("posted", ""))

    if posted is not None and posted > days:
        return False

    # Experience filter
    if not matches_experience(job, min_exp, max_exp):
        return False

    return True


async def first_text(card, selectors):
    for selector in selectors:
        try:
            locator = card.locator(selector)

            if await locator.count():
                value = clean(
                    await locator.first.inner_text()
                )

                if value:
                    return value

        except Exception:
            continue

    return ""


async def first_attribute(card, selectors, attribute):
    for selector in selectors:
        try:
            locator = card.locator(selector)

            if await locator.count():
                value = await locator.first.get_attribute(
                    attribute
                )

                if value:
                    return clean(value)

        except Exception:
            continue

    return ""


async def extract_job(card, role, location):
    title = await first_text(
        card,
        [
            "a.title",
            "a[class*='title']",
            "a[href*='job-listings']",
            "a[href*='/job/']",
        ],
    )

    if not title:
        return None

    company = await first_text(
        card,
        [
            "a.comp-name",
            "[class*='comp-name']",
            "[class*='company']",
        ],
    )

    job_location = await first_text(
        card,
        [
            ".locWdth",
            "[class*='locWdth']",
            "[class*='location']",
        ],
    )

    experience = await first_text(
        card,
        [
            ".expwdth",
            "[class*='expwdth']",
            "[class*='experience']",
        ],
    )

    salary = await first_text(
        card,
        [
            ".sal",
            "[class*='sal']",
            "[class*='salary']",
        ],
    )

    posted = await first_text(
        card,
        [
            ".job-post-day",
            "[class*='job-post-day']",
            "[class*='posted']",
        ],
    )

    description = await first_text(
        card,
        [
            ".job-desc",
            "[class*='job-desc']",
            "[class*='description']",
        ],
    )

    url = await first_attribute(
        card,
        [
            "a.title",
            "a[href*='job-listings']",
            "a[href*='/job/']",
            "a[class*='title']",
        ],
        "href",
    )

    if url.startswith("/"):
        url = "https://www.naukri.com" + url

    combined = (
        job_location + " " + description
    ).lower()

    if "remote" in combined:
        work_mode = "Remote"
    elif "hybrid" in combined:
        work_mode = "Hybrid"
    else:
        work_mode = "On-site / Unknown"

    return {
        "title": title,
        "company": company,
        "location": job_location or location,
        "experience": experience,
        "salary": salary,
        "posted": posted,
        "work_mode": work_mode,
        "description": description,
        "skills": description,
        "url": url,
        "search_role": role,
        "search_location": location,
    }


async def find_job_cards(page):
    selectors = [
        "div.cust-job-tuple",
        "div[class*='cust-job-tuple']",
        "article[class*='jobTuple']",
        "div[class*='jobTuple']",
        "div[class*='job-tuple']",
    ]

    for selector in selectors:
        try:
            locator = page.locator(selector)
            count = await locator.count()

            if count > 0:
                print(
                    f"CARDS_SELECTOR|{selector}|{count}",
                    flush=True,
                )
                return locator

        except Exception:
            continue

    return None


async def scrape_one(page, role, location, days):
    role_slug = quote(role).replace("%20", "-").lower()
    location_slug = quote(location).replace("%20", "-").lower()

    url = (
        f"https://www.naukri.com/"
        f"{role_slug}-jobs-in-{location_slug}"
        f"?k={quote(role)}"
        f"&l={quote(location)}"
    )

    print(
        f"SEARCH|{role}|{location}",
        flush=True,
    )

    try:
        await page.goto(
            url,
            wait_until="domcontentloaded",
            timeout=30000,
        )

    except Exception as error:
        print(
            f"WARN|goto|{clean(error)}",
            flush=True,
        )
        return []

    print(
        f"PAGE_TITLE|{clean(await page.title())}",
        flush=True,
    )

    # Naukri hydrates the results grid client-side and can take 10s+.
    # Poll for job cards instead of relying on a fixed delay.
    cards = None
    waited = 0
    while waited < 30_000:
        cards = await find_job_cards(page)

        if cards is not None:
            break

        if waited == 6_000:
            try:
                await page.mouse.wheel(0, 1800)
            except Exception:
                pass

        await page.wait_for_timeout(2_000)
        waited += 2_000

    if cards is None:
        print(
            "CARDS|0",
            flush=True,
        )
        return []

    count = await cards.count()

    print(
        f"CARDS|{count}",
        flush=True,
    )

    jobs = []

    for index in range(min(count, 20)):
        try:
            job = await extract_job(
                cards.nth(index),
                role,
                location,
            )

            if job:
                posted_days = parse_days(
                    job.get("posted", "")
                )

                if (
                    posted_days is None
                    or posted_days <= days
                ):
                    jobs.append(job)

        except Exception as error:
            print(
                f"WARN|card={index}|{clean(error)}",
                flush=True,
            )

    print(
        f"MATCHED|{role}|{location}|{len(jobs)}",
        flush=True,
    )

    return jobs


def deduplicate(jobs):
    seen = set()
    result = []

    for job in jobs:
        url = clean(job.get("url", ""))

        key = (
            url
            if url
            else (
                clean(job.get("title", "")).lower(),
                clean(job.get("company", "")).lower(),
                clean(job.get("location", "")).lower(),
            )
        )

        if key not in seen:
            seen.add(key)
            result.append(job)

    return result


def save_csv(jobs):
    fields = [
        "title",
        "company",
        "location",
        "experience",
        "salary",
        "posted",
        "work_mode",
        "description",
        "skills",
        "url",
        "search_role",
        "search_location",
    ]

    with CSV_FILE.open(
        "w",
        newline="",
        encoding="utf-8-sig",
    ) as file:

        writer = csv.DictWriter(
            file,
            fieldnames=fields,
        )

        writer.writeheader()
        writer.writerows(jobs)

    return str(CSV_FILE.resolve())


async def run(args):
    print(
        f"START|roles={len(args.roles)}|"
        f"locations={len(args.locations)}|"
        f"days={args.days}|"
        f"pages={args.max_pages}|"
        f"exp={args.min_exp}-{args.max_exp}",
        flush=True,
    )

    async with async_playwright() as playwright:

        browser = await playwright.chromium.launch(
            headless=False,
            args=["--disable-blink-features=AutomationControlled"],
        )

        context = await browser.new_context(
            viewport={
                "width": 1440,
                "height": 900,
            },
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 "
                "(KHTML, like Gecko) "
                "Chrome/151.0.0.0 Safari/537.36"
            ),
            locale="en-US",
        )

        page = await context.new_page()

        all_jobs = []

        for role in args.roles:
            for location in args.locations:

                jobs = await scrape_one(
                    page,
                    role,
                    location,
                    args.days,
                )

                all_jobs.extend(jobs)

        await browser.close()

    unique_jobs = deduplicate(all_jobs)

    final_jobs = [
        job
        for job in unique_jobs
        if is_matching_job(
            job,
            args.days,
            args.min_exp,
            args.max_exp,
        )
    ]

    csv_path = save_csv(final_jobs)

    print(
        f"SUMMARY|scraped={len(all_jobs)}|"
        f"unique={len(unique_jobs)}|"
        f"matched={len(final_jobs)}|"
        f"csv={csv_path}",
        flush=True,
    )

    for job in final_jobs:
        print(
            "JOB|"
            + clean(job["title"])
            + "|"
            + clean(job["company"])
            + "|"
            + clean(job["location"])
            + "|"
            + clean(job["experience"])
            + "|"
            + clean(job["salary"])
            + "|"
            + clean(job["posted"])
            + "|"
            + clean(job["url"]),
            flush=True,
        )

    if args.json:
        print("JSON|" + json.dumps(final_jobs, ensure_ascii=False), flush=True)


parser = argparse.ArgumentParser()

parser.add_argument(
    "--roles",
    nargs="+",
    default=DEFAULT_ROLES,
)

parser.add_argument(
    "--locations",
    nargs="+",
    default=DEFAULT_LOCATIONS,
)

parser.add_argument(
    "--days",
    type=int,
    default=3,
)

parser.add_argument(
    "--max-pages",
    type=int,
    default=1,
)

parser.add_argument(
    "--min-exp",
    type=float,
    default=None,
    help="Minimum years of experience",
)

parser.add_argument(
    "--max-exp",
    type=float,
    default=None,
    help="Maximum years of experience",
)

parser.add_argument(
    "--json",
    action="store_true",
    help="Print the final jobs as one JSON line for machine ingestion.",
)


if __name__ == "__main__":
    asyncio.run(
        run(
            parser.parse_args()
        )
    )