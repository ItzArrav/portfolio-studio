import asyncio
import sys

from playwright.async_api import async_playwright


async def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: print_resume.py <html> <pdf>")

    html_path, pdf_path = sys.argv[1], sys.argv[2]

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox"],
        )
        page = await browser.new_page()
        await page.goto(f"file://{html_path}", wait_until="load")
        await page.emulate_media(media="print")
        await page.pdf(
            path=pdf_path,
            format="A4",
            print_background=True,
            display_header_footer=False,
            margin={
                "top": "10mm",
                "right": "11mm",
                "bottom": "10mm",
                "left": "11mm",
            },
        )
        await browser.close()


asyncio.run(main())
