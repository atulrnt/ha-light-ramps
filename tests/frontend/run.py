"""Run the browser fixtures in headless Chromium and fail unless every test passes."""

import pathlib
import re
import sys

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright


def main() -> int:
    failed = []
    pages = sorted(pathlib.Path(__file__).parent.glob("*.html"))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for fixture in pages:
            page = browser.new_page()
            page.goto(fixture.resolve().as_uri())
            try:
                # Each fixture puts "N/M passed" in the title when it finishes.
                page.wait_for_function("document.title.endsWith('passed')", timeout=90_000)
            except PlaywrightTimeoutError:
                pass
            summary = re.search(r"(\d+)/(\d+) passed$", page.title())
            print(f"== {fixture.name}\n{page.inner_text('#results')}")
            if not summary or summary[1] != summary[2] or summary[2] == "0":
                failed.append(fixture.name)
            page.close()
        browser.close()
    if failed or not pages:
        print(f"FAILED: {', '.join(failed) or 'no fixtures found'}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
