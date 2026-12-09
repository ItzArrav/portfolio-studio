"""Sample public LinkedIn job titles for role suggestions.

This only reads public search-result pages. It never signs in, clicks Apply,
or stores LinkedIn credentials.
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


async def scrape_titles(queries: list[str], location: str, limit: int) -> list[str]:
    titles: list[str] = []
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
        for query in queries[:3]:
            url = (
                "https://www.linkedin.com/jobs/search?keywords="
                f"{urllib.parse.quote(query)}&location={urllib.parse.quote(location)}"
            )
            try:
                response = await page.goto(url, wait_until="domcontentloaded", timeout=45_000)
                await page.wait_for_timeout(3500)
                if response and response.status >= 400:
                    continue
                found = await page.evaluate(
                    """() => Array.from(document.querySelectorAll(
                      '.job-search-card__title, .base-search-card__title, a[href*="/jobs/view/"]'
                    )).map((el) => (el.innerText || '').trim()).filter(Boolean)"""
                )
                for title in found:
                    title = " ".join(title.split())
                    if 3 <= len(title) <= 90 and title not in titles:
                        titles.append(title)
                    if len(titles) >= limit:
                        break
            except Exception:
                continue
            if len(titles) >= limit:
                break
        await browser.close()
    return titles[:limit]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--queries", nargs="+", required=True)
    parser.add_argument("--location", default="India")
    parser.add_argument("--limit", type=int, default=24)
    args = parser.parse_args()
    titles = asyncio.run(scrape_titles(args.queries, args.location, args.limit))
    print("JSON|" + json.dumps(titles, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
