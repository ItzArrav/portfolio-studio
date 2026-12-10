"""Scrape public LinkedIn job search cards.

No login, no messaging, no applications. Only public search-result pages.
"""
import argparse
import asyncio
import json
import urllib.parse

from playwright.async_api import async_playwright

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)


async def scrape(queries: list[str], location: str, limit: int, detail_limit: int) -> list[dict]:
    jobs: list[dict] = []
    seen: set[str] = set()
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-blink-features=AutomationControlled"],
        )
        context = await browser.new_context(
            user_agent=USER_AGENT,
            locale="en-IN",
            viewport={"width": 1366, "height": 900},
        )
        page = await context.new_page()
        for query in queries[:4]:
            url = (
                "https://www.linkedin.com/jobs/search?keywords="
                f"{urllib.parse.quote(query)}&location={urllib.parse.quote(location)}"
            )
            try:
                response = await page.goto(url, wait_until="domcontentloaded", timeout=45_000)
                await page.wait_for_timeout(3500)
                if response and response.status >= 400:
                    continue
                cards = await page.evaluate(
                    """() => Array.from(document.querySelectorAll(
                      '.job-search-card, .base-card, li'
                    )).map((card) => {
                      const link = card.querySelector('a[href*="/jobs/view/"]');
                      if (!link) return null;
                      const title = (
                        card.querySelector('.job-search-card__title, .base-search-card__title')?.innerText ||
                        link.innerText || ''
                      ).trim();
                      const company = (
                        card.querySelector('.job-search-card__company-name, .base-search-card__subtitle')?.innerText || ''
                      ).trim();
                      const location = (
                        card.querySelector('.job-search-card__location, .job-search-card__location')?.innerText || ''
                      ).trim();
                      const time = card.querySelector('time');
                      return {
                        title,
                        company,
                        location,
                        postedAt: time?.getAttribute('datetime') || '',
                        postedText: time?.innerText?.trim() || '',
                        url: link.href,
                      };
                    }).filter(Boolean)"""
                )
                for job in cards:
                    clean_url = str(job.get("url") or "").split("?")[0]
                    if not clean_url or clean_url in seen:
                        continue
                    seen.add(clean_url)
                    jobs.append({**job, "url": clean_url})
                    if len(jobs) >= limit:
                        break
            except Exception:
                continue
            if len(jobs) >= limit:
                break
        # The cards often omit the years requirement. Open a small number of
        # public detail pages so the Node filter can verify 0–2 years.
        detail_jobs = jobs[: max(0, detail_limit)]
        sem = asyncio.Semaphore(4)

        async def enrich(job: dict) -> None:
            async with sem:
                detail = await context.new_page()
                try:
                    response = await detail.goto(
                        job["url"], wait_until="domcontentloaded", timeout=20_000
                    )
                    if response and response.status >= 400:
                        return
                    await detail.wait_for_timeout(1000)
                    text = await detail.evaluate(
                        """() => {
                          const el = document.querySelector(
                            '.show-more-less-html__markup, .description__text, section.description'
                          );
                          return ((el && el.innerText) || (document.body && document.body.innerText) || '').slice(0, 5000);
                        }"""
                    )
                    if text:
                        job["description"] = " ".join(str(text).split())
                except Exception:
                    return
                finally:
                    await detail.close()

        await asyncio.gather(*(enrich(job) for job in detail_jobs))
        await browser.close()
    return jobs[:limit]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--queries", nargs="+", required=True)
    parser.add_argument("--location", default="India")
    parser.add_argument("--limit", type=int, default=25)
    parser.add_argument("--detail-limit", type=int, default=20)
    args = parser.parse_args()
    jobs = asyncio.run(
        scrape(args.queries, args.location, args.limit, args.detail_limit)
    )
    print("JSON|" + json.dumps(jobs, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
