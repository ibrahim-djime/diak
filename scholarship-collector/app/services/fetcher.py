import random
import socket
import threading
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

from app.config.settings import settings
from app.utils.logging import setup_logging

logger = setup_logging()
socket.setdefaulttimeout(settings.REQUEST_TIMEOUT)

RETRYABLE_STATUS = {429, 500, 502, 503, 504}
BLOCKED_STATUS = {401, 403, 406, 412}
GONE_STATUS = {404, 410}


class FetchResult:
    def __init__(self, url, html, final_url, status_code,
                 attempts=1, status_class="ok", retry_after_used=None,
                 robots=None):
        self.url = url
        self.html = html
        self.final_url = final_url
        self.status_code = status_code
        self.attempts = attempts
        self.status_class = status_class
        self.retry_after_used = retry_after_used
        self.robots = robots or {}


def classify_status(status_code):
    if status_code in BLOCKED_STATUS:
        return "source_bloquee"
    if status_code in GONE_STATUS:
        return "source_indisponible"
    if status_code in RETRYABLE_STATUS or status_code >= 500:
        return "source_instable"
    return "ok"


def classify_exception(exc):
    name = type(exc).__name__
    if name in ("Timeout", "ConnectTimeout", "ReadTimeout", "TimeoutError"):
        return "source_instable"
    if name == "HTTPError" and getattr(exc, "response", None) is not None:
        return classify_status(exc.response.status_code)
    return "source_instable"


class Fetcher:

    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": settings.USER_AGENT,
            "Accept": (
                "text/html,application/xhtml+xml,"
                "application/xml;q=0.9,image/avif,"
                "image/webp,*/*;q=0.8"
            ),
            "Accept-Language": "en-US,en;q=0.9,fr;q=0.8",
            "Connection": "keep-alive",
        })
        self._last_request = {}
        self._robots_cache = {}

    def _polite_wait(self, url):
        if not settings.POLITE_DELAY_MIN or settings.POLITE_DELAY_MAX <= 0:
            return
        domain = urlsplit(url).netloc.lower()
        delay = random.uniform(settings.POLITE_DELAY_MIN, settings.POLITE_DELAY_MAX)
        previous = self._last_request.get(domain)
        if previous is not None:
            remaining = previous + delay - time.monotonic()
            if remaining > 0:
                time.sleep(remaining)
        self._last_request[domain] = time.monotonic()

    @staticmethod
    def _retry_after_seconds(response):
        value = response.headers.get("Retry-After")
        if not value:
            return None
        try:
            return max(0.0, min(float(value), 30.0))
        except (TypeError, ValueError):
            try:
                when = parsedate_to_datetime(value)
                if when.tzinfo is None:
                    when = when.replace(tzinfo=timezone.utc)
                return max(0.0, min(
                    (when - datetime.now(timezone.utc)).total_seconds(), 30.0
                ))
            except Exception:
                return None

    def check_robots(self, url):
        parts = urlsplit(url)
        base = "%s://%s" % (parts.scheme, parts.netloc)
        if base in self._robots_cache:
            return dict(self._robots_cache[base])
        result = {
            "consulted": False,
            "available": False,
            "allowed": True,
            "note": "non consulté",
        }
        if not settings.RESPECT_ROBOTS_TXT:
            result["note"] = "désactivé par configuration"
            self._robots_cache[base] = result
            return dict(result)
        robot_url = base + "/robots.txt"
        try:
            self._polite_wait(robot_url)
            response = self.session.get(
                robot_url,
                timeout=settings.REQUEST_TIMEOUT,
                allow_redirects=True,
            )
            result["consulted"] = True
            if response.status_code == 200:
                parser = RobotFileParser()
                parser.parse(response.text.splitlines())
                result["available"] = True
                result["allowed"] = parser.can_fetch(settings.USER_AGENT, url)
                result["note"] = (
                    "autorisé" if result["allowed"] else "interdit par robots.txt"
                )
            else:
                result["note"] = "robots.txt indisponible (HTTP %s)" % response.status_code
        except Exception as exc:
            result["consulted"] = True
            result["note"] = "robots.txt inaccessible (%s)" % type(exc).__name__
        self._robots_cache[base] = result
        return dict(result)

    def fetch_requests(self, url, robots=None):
        attempts = 0
        retry_after_used = None
        last_exc = None
        while attempts <= settings.REQUEST_RETRIES:
            attempts += 1
            self._polite_wait(url)
            try:
                response = self.session.get(
                    url,
                    timeout=settings.REQUEST_TIMEOUT,
                    allow_redirects=True,
                )
                status = response.status_code
                if status in RETRYABLE_STATUS and attempts <= settings.REQUEST_RETRIES:
                    wait = self._retry_after_seconds(response)
                    if wait is not None:
                        retry_after_used = wait
                        time.sleep(wait)
                    else:
                        time.sleep(
                            settings.RETRY_BACKOFF_SECONDS * (2 ** (attempts - 1))
                        )
                    continue
                if status >= 400:
                    return FetchResult(
                        url=url,
                        html="",
                        final_url=response.url,
                        status_code=status,
                        attempts=attempts,
                        status_class=classify_status(status),
                        retry_after_used=retry_after_used,
                        robots=robots,
                    )
                return FetchResult(
                    url=url,
                    html=response.text,
                    final_url=response.url,
                    status_code=status,
                    attempts=attempts,
                    status_class="ok",
                    retry_after_used=retry_after_used,
                    robots=robots,
                )
            except requests.RequestException as exc:
                last_exc = exc
                if attempts > settings.REQUEST_RETRIES:
                    break
                time.sleep(settings.RETRY_BACKOFF_SECONDS * (2 ** (attempts - 1)))
        raise last_exc if last_exc else RuntimeError("Échec de récupération: " + url)

    def fetch_browser(self, url):
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(user_agent=settings.USER_AGENT)
            page = context.new_page()
            page.goto(url, wait_until="domcontentloaded",
                      timeout=settings.REQUEST_TIMEOUT * 1000)
            page.wait_for_timeout(3000)
            html = page.content()
            final_url = page.url
            browser.close()
        return FetchResult(
            url=url,
            html=html,
            final_url=final_url,
            status_code=200,
            robots={},
        )

    def _is_javascript_page(self, html):
        soup = BeautifulSoup(html, "html.parser")
        text = soup.get_text(" ", strip=True)
        scripts = soup.find_all("script")
        return len(text) < 1000 or len(scripts) > 20

    def fetch(self, url, render_js=False):
        robots = self.check_robots(url)
        if not robots.get("allowed", True):
            result = FetchResult(
                url=url, html="", final_url=url, status_code=0,
                status_class="robots_interdit", robots=robots,
            )
            return result

        result_holder = {}
        error_holder = {}

        def worker():
            try:
                result_holder["result"] = self.fetch_requests(url, robots)
            except Exception as exc:
                error_holder["error"] = exc

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()
        max_seconds = (
            settings.REQUEST_TIMEOUT * (settings.REQUEST_RETRIES + 2) + 30
        )
        thread.join(max_seconds)
        if thread.is_alive():
            raise TimeoutError("Timeout global lors de la récupération de " + url)
        if "error" in error_holder:
            exc = error_holder["error"]
            exc.status_class = classify_exception(exc)
            raise exc

        result = result_holder["result"]
        if render_js and settings.ENABLE_BROWSER and self._is_javascript_page(result.html):
            try:
                browser_result = self.fetch_browser(url)
                browser_result.robots = robots
                return browser_result
            except Exception as exc:
                logger.warning("Rendu JavaScript indisponible pour %s : %s", url, exc)
        return result
