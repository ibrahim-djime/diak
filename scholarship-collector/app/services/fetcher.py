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
                 robots=None, content=b"", content_type=None,
                 browser_used=False, browser_error=None):
        self.url = url
        self.html = html
        self.final_url = final_url
        self.status_code = status_code
        self.attempts = attempts
        self.status_class = status_class
        self.retry_after_used = retry_after_used
        self.robots = robots or {}
        self.content = content
        self.content_type = content_type
        self.browser_used = browser_used
        self.browser_error = browser_error


def classify_status(status_code):
    if status_code == 429:
        return "rate_limited"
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
        return "timeout"
    if "NameResolution" in name or "Failed to resolve" in str(exc):
        return "dns_error"
    if name == "SSLError":
        return "tls_error"
    if name == "HTTPError" and getattr(exc, "response", None) is not None:
        return classify_status(exc.response.status_code)
    if name == "ConnectionError":
        return "connection_error"
    return "network_error"


class Fetcher:
    _shared_state_lock = threading.Lock()
    _shared_domain_locks = {}
    _shared_last_request = {}
    _shared_robots_cache = {}

    def __init__(self):
        self._session_local = threading.local()
        self._last_request = self._shared_last_request
        self._robots_cache = self._shared_robots_cache

    @property
    def session(self):
        session = getattr(self._session_local, "session", None)
        if session is None:
            session = requests.Session()
            session.headers.update({
                "User-Agent": settings.USER_AGENT,
                "Accept": (
                    "text/html,application/xhtml+xml,"
                    "application/xml;q=0.9,image/avif,"
                    "image/webp,*/*;q=0.8"
                ),
                "Accept-Language": "en-US,en;q=0.9,fr;q=0.8",
                "Connection": "keep-alive",
            })
            self._session_local.session = session
        return session

    @classmethod
    def _domain_lock(cls, url):
        domain = urlsplit(url).netloc.lower()
        with cls._shared_state_lock:
            lock = cls._shared_domain_locks.get(domain)
            if lock is None:
                lock = threading.Lock()
                cls._shared_domain_locks[domain] = lock
            return lock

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
            "sitemaps": [],
        }
        if not settings.RESPECT_ROBOTS_TXT:
            result["note"] = "désactivé par configuration"
            self._robots_cache[base] = result
            return dict(result)
        robot_url = base + "/robots.txt"
        try:
            with self._domain_lock(robot_url):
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
                result["sitemaps"] = parser.site_maps() or []
                result["note"] = (
                    "autorisé" if result["allowed"] else "interdit par robots.txt"
                )
            else:
                result["note"] = "robots.txt indisponible (HTTP %s)" % response.status_code
        except Exception as exc:
            result["consulted"] = True
            result["note"] = "robots.txt inaccessible (%s: %s)" % (
                type(exc).__name__, exc
            )
        self._robots_cache[base] = result
        return dict(result)

    def fetch_requests(self, url, robots=None):
        attempts = 0
        retry_after_used = None
        last_exc = None
        while attempts <= settings.REQUEST_RETRIES:
            attempts += 1
            try:
                with self._domain_lock(url):
                    self._polite_wait(url)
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
                        content=response.content,
                        content_type=response.headers.get("Content-Type"),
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
                    content=response.content,
                    content_type=response.headers.get("Content-Type"),
                )
            except requests.RequestException as exc:
                last_exc = exc
                if attempts > settings.REQUEST_RETRIES:
                    break
                time.sleep(settings.RETRY_BACKOFF_SECONDS * (2 ** (attempts - 1)))
        raise last_exc if last_exc else RuntimeError("Échec de récupération: " + url)

    def fetch_browser(self, url):
        from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(user_agent=settings.USER_AGENT)
            page = context.new_page()
            try:
                try:
                    response = page.goto(
                        url,
                        wait_until="commit",
                        timeout=settings.REQUEST_TIMEOUT * 1000,
                    )
                except PlaywrightTimeoutError:
                    if page.url == "about:blank":
                        raise
                    response = None
                try:
                    page.wait_for_load_state(
                        "domcontentloaded",
                        timeout=min(settings.REQUEST_TIMEOUT * 1000, 8000),
                    )
                except PlaywrightTimeoutError:
                    page.wait_for_timeout(1000)
                try:
                    page.wait_for_load_state(
                        "networkidle",
                        timeout=min(settings.REQUEST_TIMEOUT * 1000, 5000),
                    )
                except PlaywrightTimeoutError:
                    page.wait_for_timeout(1000)
                html = page.content()
                final_url = page.url
                status_code = response.status if response else 0
            finally:
                browser.close()
        return FetchResult(
            url=url,
            html=html,
            final_url=final_url,
            status_code=status_code or 0,
            robots={},
            content=html.encode("utf-8"),
            content_type="text/html",
            browser_used=True,
        )

    def _is_javascript_page(self, html):
        soup = BeautifulSoup(html, "html.parser")
        text = soup.get_text(" ", strip=True)
        scripts = soup.find_all("script")
        shell = any(
            soup.find(id=identifier)
            for identifier in ("app", "root", "__next", "__nuxt")
        )
        return len(text) < 1000 or (
            shell and len(text) < 2500
        ) or len(scripts) > 20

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
            error = TimeoutError(
                "Timeout global lors de la récupération de " + url
            )
            if not (render_js and settings.ENABLE_BROWSER):
                raise error
            try:
                browser_result = self.fetch_browser(url)
                browser_result.robots = robots
                return browser_result
            except Exception as exc:
                error = RuntimeError(
                    "Récupération HTTP et rendu JavaScript indisponibles "
                    "pour %s: %s" % (url, exc)
                )
                error.status_class = "javascript_required"
                raise error from exc
        if "error" in error_holder:
            exc = error_holder["error"]
            status_class = classify_exception(exc)
            if (
                render_js and settings.ENABLE_BROWSER
                and status_class == "timeout"
            ):
                try:
                    browser_result = self.fetch_browser(url)
                    browser_result.robots = robots
                    return browser_result
                except Exception as browser_exc:
                    error = RuntimeError(
                        "Timeout HTTP et rendu JavaScript indisponible "
                        "pour %s: %s" % (url, browser_exc)
                    )
                    error.status_class = "javascript_required"
                    raise error from browser_exc
            exc.status_class = status_class
            raise exc

        result = result_holder["result"]
        if (
            render_js and settings.ENABLE_BROWSER
            and result.status_code in RETRYABLE_STATUS
        ):
            try:
                browser_result = self.fetch_browser(url)
                browser_result.robots = robots
                return browser_result
            except Exception as exc:
                error = RuntimeError(
                    "HTTP %s puis rendu JavaScript indisponible pour %s: %s"
                    % (result.status_code, url, exc)
                )
                error.status_class = "javascript_required"
                raise error from exc
        javascript_page = self._is_javascript_page(result.html)
        if (
            render_js
            and result.status_code is not None
            and result.status_code < 400
            and settings.ENABLE_BROWSER
            and javascript_page
        ):
            try:
                browser_result = self.fetch_browser(url)
                browser_result.robots = robots
                return browser_result
            except Exception as exc:
                result.browser_error = (
                    "Rendu JavaScript indisponible pour %s: %s" % (url, exc)
                )
                return result
        if render_js and not settings.ENABLE_BROWSER and javascript_page:
            error = RuntimeError(
                "Contenu JavaScript nécessaire, mais ENABLE_BROWSER est désactivé."
            )
            error.status_class = "javascript_required"
            raise error
        return result
