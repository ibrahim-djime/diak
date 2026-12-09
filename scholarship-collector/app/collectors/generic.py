from collections import Counter
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

from app.collectors.base import BaseCollector
from app.config.settings import settings
from app.models.scholarship import Scholarship
from app.services.identity import normalize_title
from app.services.normalizer import (
    Normalizer,
    detect_deadline,
    detect_funding,
    detect_levels,
)

SCHOLARSHIP_WORDS = [
    "scholarship", "scholarships", "fellowship", "fellowships",
    "grant", "grants", "bourse", "bourses", "appel à candidatures",
    "appel aux candidatures", "study award", "funding programme",
]

APPLICATION_WORDS = [
    "apply", "application", "applications", "apply now",
    "candidature", "candidatures", "postuler", "postulez",
]

DEADLINE_WORDS = [
    "deadline", "application deadline", "closing date", "last date",
    "date limite", "date de clôture",
]

# Ces marqueurs ne sont appliqués qu'au titre, au libellé de lien et à l'URL.
# Jamais au texte intégral de la page : les vraies pages de bourses parlent
# de FAQ, d'éligibilité, de critères ou de "how to apply".
INFORMATIONAL_MARKERS = [
    "faq", "frequently asked", "eligibility", "criteria", "fields of study",
    "host universit", "application guidance", "how to apply",
    "application procedure", "find a course", "find a programme",
    "find a program", "about us", "why study", "why khs",
    "application timeline", "selection procedure", "reflection questions",
    "participation fees", "before you apply", "online application",
    "application deadlines", "breadcrumb", "grantee directory",
    "privacy", "cookie", "contact us", "login", "sign in",
    "news", "blog", "sitemap", "terms and conditions",
    "how to get", "creative europe", "europe for citizens",
    "eu aid volunteers", "erasmus+", "catalogue", "checklist",
    "prepare your arrival", "user guide", "onboarding", "alumni",
    "networking event", "survey", "statistics", "rules", "guide",
    "report", "panel", "how to",
]

GENERIC_TITLES = {
    "scholarships", "scholarship", "grants", "grant", "funding",
    "opportunities", "programmes", "programs", "catalogue", "catalog",
    "erasmus", "how to get a grant", "how to apply", "apply",
    "application", "study", "studies", "projects", "calls",
    "apply for scholarships", "scholarship search", "search",
    "scholarships filter search", "funding and grants",
}

NEGATIVE_URL_PARTS = [
    "/faq", "/contact", "/privacy", "/cookie", "/login", "/sign-in",
    "/news", "/blog", "/about", "/terms", "/sitemap", "/search",
    "/brief", "/publication", "/dam/", "/survey", "/alumni", "/event",
    "/impressum", "/statistics", "/how-to-apply", "/before-you-apply",
    "/filter-search", "/how-we-work", "/host-organisations",
]

MIN_SCORE = 4

STRONG_OPEN_MARKERS = [
    "applications are open", "application is open", "applications open",
    "now open", "open for applications", "accepting applications",
    "apply now", "apply today", "candidatures ouvertes",
    "candidatures en cours", "appel à candidatures ouvert",
    "call for applications", "request for applications",
]


def should_accept(score, informational, title, label, text):
    """Décision finale : exige un signal d'offre vérifiable, pas seulement
    le mot "open" isolé dans une page de navigation ou d'information."""
    generic_title = (
        normalize_title(title) in GENERIC_TITLES
        or len((title or "").strip()) < 20
    )
    if score < MIN_SCORE or informational or generic_title:
        return False
    lower = (text or "").lower()
    title_signal = any(
        word in (str(title or "") + " " + str(label or "")).lower()
        for word in SCHOLARSHIP_WORDS
    )
    deadline = detect_deadline(text)
    strong_open = any(marker in lower for marker in STRONG_OPEN_MARKERS)
    multi_signal = (
        title_signal
        and detect_funding(text) != "unknown"
        and bool(detect_levels(text))
        and "apply" in lower
    )
    return bool(
        (deadline or strong_open or multi_signal)
        and (title_signal or deadline)
    )


class GenericCollector(BaseCollector):

    def __init__(self, source, fetcher, deadline_check=None):
        super().__init__(source)
        self.fetcher = fetcher
        self.normalizer = Normalizer()
        self.deadline_check = deadline_check or (lambda: False)
        self.report = {
            "source": source["name"],
            "url": source["url"],
            "pages_examined": 0,
            "pages_hub": 0,
            "accepted_pages": 0,
            "accepted_details": [],
            "rejected_pages": [],
            "rejection_reasons": Counter(),
            "errors": [],
            "notes": [],
            "robots": {},
            "root_status": None,
            "root_status_class": None,
            "source_status": "ok",
            "bounds": {
                "max_depth": settings.MAX_CRAWL_DEPTH,
                "max_child_pages": settings.MAX_CHILD_PAGES_PER_SOURCE,
                "child_pages_examined": 0,
                "depth_reached": 0,
                "limit_reached": False,
            },
        }

    # ------------------------------------------------------------------
    # OUTILS DE TEXTE
    # ------------------------------------------------------------------

    def _clean_text(self, soup):
        for element in soup(["script", "style", "noscript", "svg"]):
            element.decompose()
        return soup.get_text(" ", strip=True)

    def _main_text(self, soup):
        """Contenu principal uniquement, sans menus ni pied de page."""
        for element in soup([
            "nav", "header", "footer", "aside",
            "script", "style", "noscript", "svg",
        ]):
            element.decompose()
        main = (
            soup.find("main") or soup.find("article")
            or soup.find(id="main") or soup.find(attrs={"role": "main"})
        )
        return (main or soup).get_text(" ", strip=True)

    @staticmethod
    def _is_hub(url):
        path = urlparse(url or "").path.rstrip("/").lower()
        return path.endswith("/scholarships") or path.endswith(
            "/apply/scholarships"
        )

    @staticmethod
    def _refine_title(title, url):
        base = (title or "").strip()
        lowered = normalize_title(base)
        if lowered not in GENERIC_TITLES and not lowered.startswith("world bank scholarships"):
            return base
        parts = [
            part for part in urlparse(url).path.split("/")
            if part and part.lower() not in (
                "en", "fr", "programs", "scholarships", "apply", "www",
            )
        ]
        if not parts:
            return base
        slug = parts[-1].replace("-", " ").replace("_", " ").strip()
        aliases = {
            "jj wbgsp": "JJ/WBGSP",
            "japanese nationals": "Japanese nationals",
            "promotion and outreach": "Promotion and outreach",
        }
        qualifier = aliases.get(slug.lower(), slug.capitalize())
        if len(qualifier) < 4 or qualifier.lower() in ("scholarships", "index"):
            return base
        return "%s – %s" % (base, qualifier)

    @staticmethod
    def _nationality_hint(url, text):
        combined = (url + " " + text).lower()
        if "japanese nationals" in combined or "japanese-nationals" in combined:
            return "Japon (ressortissants japonais)"
        return None

    @staticmethod
    def _meta(soup, *keys):
        for key in keys:
            tag = soup.find("meta", attrs={"property": key}) or \
                soup.find("meta", attrs={"name": key}) or \
                soup.find("meta", attrs={"itemprop": key})
            if tag and tag.get("content"):
                return tag["content"].strip()
        return None

    def _is_informational(self, title="", url="", label=""):
        combined = " ".join([title or "", label or "", url or ""]).lower()
        for marker in INFORMATIONAL_MARKERS:
            if marker in combined:
                return True, "page informative (titre/libellé/URL: %s)" % marker
        path = urlparse(url or "").path.lower()
        for marker in NEGATIVE_URL_PARTS:
            if path.startswith(marker) or marker in path:
                return True, "URL de navigation (%s)" % marker
        return False, ""

    def _is_excluded_page(self, title="", url="", label=""):
        excluded, _reason = self._is_informational(title, url, label)
        return excluded

    def _is_relevant(self, text):
        lower = (text or "").lower()
        return (
            any(word in lower for word in SCHOLARSHIP_WORDS)
            and any(word in lower for word in APPLICATION_WORDS)
        )

    def _has_deadline_or_status(self, text):
        lower = (text or "").lower()
        status_words = [
            "open", "opened", "accepting applications", "apply now",
            "closed", "closes", "upcoming", "candidatures ouvertes",
        ]
        return (
            any(word in lower for word in DEADLINE_WORDS)
            or any(word in lower for word in status_words)
        )

    # ------------------------------------------------------------------
    # EXTRACTION
    # ------------------------------------------------------------------

    def _extract_title(self, soup, fallback):
        for selector in ["h1", "h2"]:
            tag = soup.find(selector)
            if tag:
                title = tag.get_text(" ", strip=True)
                if title:
                    return title.split("|")[0].split(" – ")[0].strip()
        title = self._meta(soup, "og:title", "twitter:title")
        if title:
            return title.split("|")[0].strip()
        tag = soup.find("title")
        if tag and tag.get_text(strip=True):
            return tag.get_text(" ", strip=True).split("|")[0].strip()
        return fallback

    def _extract_organization(self, soup, fallback):
        author = self._meta(soup, "author", "article:author", "og:site_name")
        if author:
            return author
        for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
            content = script.string or script.get_text() or ""
            marker = '"publisher"'
            index = content.find(marker)
            if index >= 0:
                tail = content[index:index + 500]
                name_index = tail.find('"name"')
                if name_index >= 0:
                    tail = tail[name_index + 6:]
                    quote = tail.find('"')
                    if quote >= 0:
                        end = tail.find('"', quote + 1)
                        if end > quote:
                            return tail[quote + 1:end].strip()
        return fallback

    def _extract_published_at(self, soup):
        value = self._meta(
            soup, "article:published_time", "datePublished",
            "date", "pubdate", "DC.date.issued",
        )
        if value:
            return value
        tag = soup.find("time", attrs={"datetime": True})
        if tag:
            return tag["datetime"].strip()
        for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
            content = script.string or script.get_text() or ""
            index = content.find('"datePublished"')
            if index >= 0:
                tail = content[index + 15:index + 80]
                quote = tail.find('"')
                if quote >= 0:
                    end = tail.find('"', quote + 1)
                    if end > quote:
                        return tail[quote + 1:end].strip()
        return None

    def _extract_application_url(self, soup, page_url):
        candidates = []
        for a in soup.find_all("a", href=True):
            label = a.get_text(" ", strip=True).lower()
            href = a.get("href")
            if not href:
                continue
            combined = label + " " + href.lower()
            if any(word in combined for word in APPLICATION_WORDS):
                absolute = urljoin(page_url, href)
                if urlparse(absolute).scheme in ("http", "https"):
                    candidates.append(absolute)
        return candidates[0] if candidates else page_url

    def _get_links(self, soup, base_url):
        base_domain = urlparse(base_url).netloc.lower()
        links = []
        seen = set()
        for a in soup.find_all("a", href=True):
            href = a.get("href")
            if not href:
                continue
            absolute = urljoin(base_url, href).split("#")[0]
            parsed = urlparse(absolute)
            if parsed.scheme not in ("http", "https"):
                continue
            if parsed.netloc.lower() != base_domain:
                continue
            if absolute in seen:
                continue
            seen.add(absolute)
            label = a.get_text(" ", strip=True)
            informational, _reason = self._is_informational(label, absolute, "")
            if informational:
                self.report["rejection_reasons"]["lien de navigation exclu"] += 1
                continue
            combined = (label + " " + absolute).lower()
            relevant = (
                any(w in combined for w in SCHOLARSHIP_WORDS)
                or any(w in combined for w in APPLICATION_WORDS)
            )
            links.append((label, absolute, relevant))
        links.sort(key=lambda item: (not item[2], item[0].lower()))
        return links

    # ------------------------------------------------------------------
    # CLASSIFICATION PAR SCORE
    # ------------------------------------------------------------------

    def _score_page(self, soup, text, title, url, label):
        positives = []
        negatives = []
        score = 0.0
        title_url = " ".join([title or "", label or "", url or ""]).lower()
        lower = (text or "").lower()

        if any(w in title_url for w in SCHOLARSHIP_WORDS):
            score += 3
            positives.append("terme bourse dans titre/libellé/URL")
        elif any(w in lower for w in SCHOLARSHIP_WORDS):
            score += 1
            positives.append("terme bourse dans le contenu")

        if any(w in title_url for w in APPLICATION_WORDS):
            score += 1
            positives.append("candidature dans titre/libellé")

        if self._has_deadline_or_status(lower):
            score += 2
            positives.append("date limite ou statut de candidature")

        if any(
            urlparse(a.get("href", "")).scheme in ("http", "https")
            and any(w in (a.get_text(" ", strip=True).lower() + a.get("href", "").lower())
                    for w in APPLICATION_WORDS)
            for a in soup.find_all("a", href=True)
        ):
            score += 2
            positives.append("lien de candidature présent")

        from app.services.normalizer import detect_funding, detect_levels
        if detect_funding(text) != "unknown":
            score += 1
            positives.append("financement identifié")
        if detect_levels(text):
            score += 1
            positives.append("niveau d'études identifié")
        if any(w in lower for w in ("eligib", "éligib", "conditions d'admission")):
            score += 1
            positives.append("informations d'éligibilité")
        if self._extract_published_at(soup):
            score += 0.5
            positives.append("date de publication fournie")

        informational, reason = self._is_informational(title, url, label)
        if informational:
            score -= 5
            negatives.append(reason)
        if normalize_title(title) in GENERIC_TITLES or len((title or "").strip()) < 20:
            score -= 5
            negatives.append("titre générique ou trop court")
        if len(text) < 500:
            score -= 2
            negatives.append("contenu très court (%d caractères)" % len(text))
        if not any(w in title_url for w in SCHOLARSHIP_WORDS) and \
                not self._has_deadline_or_status(lower):
            score -= 2
            negatives.append("aucun signal fort dans titre/libellé/URL")

        return score, positives, negatives, informational

    def _reject(self, url, reason, positives=None, negatives=None):
        self.report["rejected_pages"].append({
            "url": url,
            "reason": reason,
            "positives": positives or [],
            "negatives": negatives or [],
        })
        self.report["rejection_reasons"][reason] += 1

    # ------------------------------------------------------------------
    # CONSTRUCTION ET EXAMEN
    # ------------------------------------------------------------------

    def _build_scholarship(self, *, title, url, source_url, text,
                           soup, label, main_text=None):
        refined_title = self._refine_title(title, url)
        main = main_text if main_text is not None else self._main_text(soup)
        lower = (main + " " + url).lower()
        if "deadline for the reception of applications by campus france" in lower:
            context = "dépôt par l'établissement (Campus France)"
        elif "application portal" in lower and "open for two weeks" in lower:
            context = "fin de fenêtre du portail de candidature"
        elif "application window" in lower and " to " in lower:
            context = "fin de fenêtre de candidature"
        else:
            context = None
        normalized = self.normalizer.normalize(
            title=refined_title,
            organization=self._extract_organization(soup, self.source["name"]),
            source_id=self.source["id"],
            source_url=source_url,
            # L'URL de l'offre est la page examinée, pas un lien "apply"
            # éventuellement partagé entre plusieurs pages.
            application_url=url,
            description=main[:1500],
            country=self.source.get("country"),
            text=text,
            main_text=main,
            published_at=self._extract_published_at(soup),
        )
        normalized["deadline_context"] = (
            context if normalized.get("deadline") else None
        )
        normalized["semantic_key"] = "|".join([
            self.source["id"], normalize_title(title)
        ])
        nationality = self._nationality_hint(url, main)
        if nationality and not normalized.get("eligible_countries"):
            normalized["eligible_countries"] = nationality
        return Scholarship(**normalized)

    def _examine(self, url, source_url, label, depth):
        if self.deadline_check():
            self.report["notes"].append("arrêt: timeout global atteint")
            self.report["bounds"]["limit_reached"] = True
            return None, []
        self.report["pages_examined"] += 1
        self.report["bounds"]["depth_reached"] = max(
            self.report["bounds"]["depth_reached"], depth
        )
        if urlparse(url).path.lower().endswith(
            (".pdf", ".doc", ".docx", ".ics", ".xlsx", ".zip")
        ):
            self._reject(url, "document binaire, pas une page d'opportunité")
            return None, []
        try:
            result = self.fetcher.fetch(
                url,
                render_js=bool(self.source.get("requires_browser")),
            )
        except Exception as exc:
            reason = "erreur de récupération (%s: %s)" % (type(exc).__name__, exc)
            self._reject(url, reason)
            self.report["errors"].append({"url": url, "error": reason})
            if getattr(exc, "status_class", None):
                self.report["source_status"] = exc.status_class
            elif depth == 0:
                self.report["source_status"] = "source_instable"
            return None, []

        if depth == 0:
            self.report["root_status"] = result.status_code
            self.report["root_status_class"] = result.status_class

        if result.status_code and result.status_code >= 400 or \
                result.status_class in ("robots_interdit", "source_bloquee",
                                        "source_indisponible", "source_instable"):
            reason = "statut source %s (%s)" % (
                result.status_code or "robots", result.status_class
            )
            self._reject(url, reason)
            self.report["source_status"] = result.status_class
            return None, []

        source_domain = urlparse(self.source["url"]).netloc.lower()
        if urlparse(result.final_url).netloc.lower() != source_domain:
            reason = "redirection hors du domaine de la source"
            self._reject(url, reason)
            return None, []

        soup = BeautifulSoup(result.html, "html.parser")
        text = self._clean_text(soup)
        title = self._extract_title(soup, label or self.source["name"])
        links = self._get_links(soup, result.final_url)

        if self._is_hub(result.final_url):
            self.report["pages_hub"] += 1
            self.report["notes"].append(
                "page hub utilisée pour la découverte : " + result.final_url
            )
            return None, links

        main_text = self._main_text(soup)
        score, positives, negatives, informational = self._score_page(
            soup, text, title, result.final_url, label
        )

        accepted = should_accept(score, informational, title, label, main_text)
        if not accepted:
            reason = "score insuffisant (%.1f/%s)" % (score, MIN_SCORE)
            if informational:
                reason = "page informative (titre/libellé/URL)"
            self._reject(url, reason, positives, negatives)
            return None, []

        scholarship = self._build_scholarship(
            title=title,
            url=result.final_url,
            source_url=source_url,
            text=text,
            soup=soup,
            label=label,
            main_text=main_text,
        )
        self.report["accepted_pages"] += 1
        self.report["accepted_details"].append({
            "title": scholarship.title,
            "url": result.final_url,
            "score": score,
            "positives": positives,
            "negatives": negatives,
        })
        return scholarship, links

    def collect(self):
        source_url = self.source["url"]
        scholarships = []
        queue = [(source_url, 0, "")]
        visited = set()
        children_examined = 0

        while queue:
            if self.deadline_check():
                self.report["notes"].append("arrêt: timeout global atteint")
                self.report["bounds"]["limit_reached"] = True
                break
            url, depth, label = queue.pop(0)
            normalized = url.split("#")[0]
            if normalized in visited:
                self.report["rejection_reasons"]["URL déjà examinée"] += 1
                continue
            visited.add(normalized)

            is_root = depth == 0
            if not is_root:
                if children_examined >= settings.MAX_CHILD_PAGES_PER_SOURCE:
                    self.report["bounds"]["limit_reached"] = True
                    self.report["notes"].append(
                        "limite de %d pages enfants atteinte" %
                        settings.MAX_CHILD_PAGES_PER_SOURCE
                    )
                    break
                children_examined += 1
                self.report["bounds"]["child_pages_examined"] = children_examined

            scholarship, links = self._examine(
                url, source_url, label, depth
            )
            if is_root:
                robots = self.fetcher._robots_cache.get(
                    "%s://%s" % (
                        urlparse(url).scheme, urlparse(url).netloc
                    ), {}
                )
                self.report["robots"] = robots
            if scholarship:
                scholarships.append(scholarship)

            if depth >= settings.MAX_CRAWL_DEPTH:
                if links:
                    self.report["notes"].append(
                        "profondeur maximale atteinte (%d)" %
                        settings.MAX_CRAWL_DEPTH
                    )
                continue

            for child_label, child_url, _relevant in links:
                if child_url.split("#")[0] not in visited:
                    queue.append((child_url, depth + 1, child_label))

        return scholarships
