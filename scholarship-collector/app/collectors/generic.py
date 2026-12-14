from collections import Counter
from copy import deepcopy
from io import BytesIO
from os.path import basename
import ipaddress
import json
import os
import re
import shutil
import zipfile
from xml.etree import ElementTree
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
    "studentship", "grant", "grants", "bursary", "bursaries",
    "financial aid", "tuition waiver", "study award", "funding programme",
    "funded programme", "call for applications", "appel à candidatures",
    "appel aux candidatures", "allocation d'études", "bourse", "bourses",
    "aide financière", "aide aux études", "financement des études",
    "beca", "becas", "ayuda financiera", "subvención", "subvenciones",
    "bolsa de estudos", "bolsas de estudo", "financiamento estudantil",
    "bolsa", "bolsas", "apoio financeiro", "منحة", "منح",
    "منح دراسية", "تمويل الدراسة", "奖学金", "助学金", "留学资助",
    "стипендия", "стипендии", "грант", "гранты",
    "финансирование обучения",
]

APPLICATION_WORDS = [
    "apply", "application", "applications", "apply now", "apply online",
    "application form", "online application", "candidature", "candidatures",
    "postuler", "postulez", "solicitar", "solicitud", "inscribirse",
    "inscrição", "candidatar", "candidatura", "تقديم", "التقديم",
    "申请", "报名", "подать заявку", "заявка", "заявки",
]

DEADLINE_WORDS = [
    "deadline", "application deadline", "closing date", "last date",
    "date limite", "date de clôture", "fecha límite", "plazo de solicitud",
    "prazo de candidatura", "data limite", "آخر أجل", "الموعد النهائي",
    "截止日期", "申请截止", "срок подачи", "дедлайн",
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
    "sitemap", "terms and conditions",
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

GENERIC_HUB_TITLES = {
    "current scholarship opportunities and public updates",
    "latest published opportunity",
}

NEGATIVE_URL_PARTS = [
    "/faq", "/privacy", "/cookie", "/login", "/sign-in", "/logout",
    "/terms", "/impressum", "/wp-json/", "/share/", "/sharer/",
]

GENERIC_HUB_PATHS = {
    "scholarships", "funding", "grants", "opportunities", "calls",
    "announcements", "results",
}

MIN_SCORE = 4

STRONG_OPEN_MARKERS = [
    "applications are open", "application is open", "applications open",
    "currently open", "currently accepting applications",
    "now open", "open until", "open for applications", "accepting applications",
    "apply now", "apply today", "candidatures ouvertes",
    "candidatures en cours", "appel à candidatures ouvert",
    "call for applications", "request for applications",
]


def should_accept(score, informational, title, label, text):
    """Décision finale : exige un signal d'offre vérifiable, pas seulement
    le mot "open" isolé dans une page de navigation ou d'information."""
    if informational:
        return False
    lower = (text or "").lower()
    title_signal = any(
        word in (str(title or "") + " " + str(label or "")).lower()
        for word in SCHOLARSHIP_WORDS
    )
    body_signal = any(word in lower for word in SCHOLARSHIP_WORDS)
    generic_title = (
        normalize_title(title) in (GENERIC_TITLES | GENERIC_HUB_TITLES)
        or len((title or "").strip()) < 5
    )
    deadline = detect_deadline(text)
    strong_open = any(marker in lower for marker in STRONG_OPEN_MARKERS)
    application_signal = any(word in lower for word in APPLICATION_WORDS)
    programme_detail = (
        detect_funding(text) != "unknown" or bool(detect_levels(text))
    )
    if not (deadline or strong_open) or not (title_signal or body_signal):
        return False
    if generic_title and not (application_signal and programme_detail):
        return False
    if score < MIN_SCORE and not (
        (deadline or strong_open)
        and body_signal
        and application_signal
        and programme_detail
    ):
        return False
    return True


def _rejection_reason(score, informational, title, text):
    if informational:
        return "page informative (titre/libellé/URL)"
    generic_title = (
        normalize_title(title) in (GENERIC_TITLES | GENERIC_HUB_TITLES)
        or len((title or "").strip()) < 5
    )
    lower = (text or "").lower()
    if not (detect_deadline(text) or any(
        marker in lower for marker in STRONG_OPEN_MARKERS
    )):
        return "aucune échéance ni annonce d'ouverture"
    if not any(word in lower for word in SCHOLARSHIP_WORDS):
        return "aucun signal de bourse dans le contenu"
    if generic_title and not (
        any(word in lower for word in APPLICATION_WORDS)
        and (
            detect_funding(text) != "unknown"
            or bool(detect_levels(text))
        )
    ):
        return "titre générique sans critères d'offre ni démarche vérifiable"
    if score < MIN_SCORE:
        return "score insuffisant (%.1f/%s)" % (score, MIN_SCORE)
    return "conditions de vérification non satisfaites"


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
            "root_results": [],
            "links_discovered": 0,
            "internal_links_discovered": 0,
            "external_links_discovered": 0,
            "trusted_external_links_discovered": 0,
            "external_link_candidates": [],
            "external_application_candidates": [],
            "pdf_detected": 0,
            "pdf_read": 0,
            "ocr_needed": 0,
            "browser_rendered": 0,
            "documents_detected": 0,
            "documents_read": 0,
            "document_failed": 0,
            "documents_unsupported": 0,
            "browser_fallbacks": 0,
            "redirects": [],
            "redirects_blocked": 0,
            "page_trace": [],
            "supporting_pages": [],
            "mali_eligibility_evidence": [],
            "document_conflicts": [],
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
        soup = deepcopy(soup)
        for element in soup(["script", "style", "noscript", "svg"]):
            element.decompose()
        return soup.get_text(" ", strip=True)

    def _main_text(self, soup):
        """Contenu principal uniquement, sans menus ni pied de page."""
        soup = deepcopy(soup)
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
        path_parts = [
            part.lower()
            for part in urlparse(url or "").path.split("/")
            if part
        ]
        return bool(path_parts and path_parts[-1] in GENERIC_HUB_PATHS)

    @staticmethod
    def _is_hub_page(url, title):
        return (
            GenericCollector._is_hub(url)
            or normalize_title(title) in GENERIC_HUB_TITLES
        )

    @staticmethod
    def _safe_http_url(url):
        try:
            parsed = urlparse(str(url or "").strip())
            hostname = parsed.hostname
        except ValueError:
            return False
        if parsed.scheme.lower() not in ("http", "https"):
            return False
        if not hostname or parsed.username or parsed.password:
            return False
        hostname = hostname.rstrip(".").lower()
        if hostname == "localhost" or hostname.endswith(
            (".localhost", ".local", ".internal")
        ):
            return False
        try:
            address = ipaddress.ip_address(hostname)
        except ValueError:
            if re.fullmatch(r"[0-9.]+", hostname):
                return False
            return True
        return address.is_global

    def _domain_is_trusted(self, candidate_url, source_url):
        host = (urlparse(candidate_url).hostname or "").lower().rstrip(".")
        source_host = (urlparse(source_url).hostname or "").lower().rstrip(".")
        if host == source_host:
            return True
        allowed = (
            self.source.get("allowed_domains")
            or self.source.get("trusted_domains")
            or []
        )
        for domain in allowed:
            trusted_host = str(domain).lower().strip().rstrip(".")
            if "://" in trusted_host:
                trusted_host = urlparse(trusted_host).hostname or ""
            trusted_host = trusted_host.split("/", 1)[0].split(":", 1)[0]
            if trusted_host.startswith("*."):
                trusted_host = trusted_host[2:]
            if host == trusted_host or host.endswith("." + trusted_host):
                return True
        return False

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
        combined = " ".join([title or "", label or ""]).lower()
        for marker in INFORMATIONAL_MARKERS:
            if marker in combined:
                return True, "page informative (titre/libellé: %s)" % marker
        path = urlparse(url or "").path.lower()
        for marker in NEGATIVE_URL_PARTS:
            if marker in path:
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

    @staticmethod
    def _jsonld_objects(soup):
        objects = []
        for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
            content = script.string or script.get_text() or ""
            try:
                parsed = json.loads(content)
            except json.JSONDecodeError:
                continue
            pending = parsed if isinstance(parsed, list) else [parsed]
            while pending:
                item = pending.pop()
                if not isinstance(item, dict):
                    continue
                graph = item.get("@graph")
                if isinstance(graph, list):
                    pending.extend(graph)
                objects.append(item)
        return objects

    def _extract_organization(self, soup, fallback):
        for item in self._jsonld_objects(soup):
            publisher = item.get("publisher")
            publishers = publisher if isinstance(publisher, list) else [publisher]
            for candidate in publishers:
                if isinstance(candidate, dict) and candidate.get("name"):
                    return str(candidate["name"]).strip()
                if isinstance(candidate, str) and candidate.strip():
                    return candidate.strip()
        organization = self._meta(soup, "og:site_name", "application-name")
        if organization:
            return organization
        author = self._meta(soup, "author", "article:author")
        return author or fallback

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
        for item in self._jsonld_objects(soup):
            value = item.get("datePublished")
            if isinstance(value, str) and value.strip():
                return value.strip()
        return None

    def _extract_application_url(self, soup, page_url):
        candidates = []
        for element in soup.find_all(["a", "form", "button"]):
            href = (
                element.get("href")
                or element.get("action")
                or element.get("data-href")
                or element.get("data-url")
            )
            if not href:
                onclick = element.get("onclick", "")
                match = re.search(
                    r"""(?:location(?:\.href)?\s*=\s*|window\.open\()\s*['"]([^'"]+)""",
                    onclick,
                    flags=re.IGNORECASE,
                )
                href = match.group(1) if match else None
            if not href:
                continue
            label = element.get_text(" ", strip=True).lower()
            combined = label + " " + str(href).lower()
            if not any(word in combined for word in APPLICATION_WORDS):
                continue
            absolute = urljoin(page_url, href)
            if not self._safe_http_url(absolute):
                continue
            lowered = combined.lower()
            if any(domain in lowered for domain in (
                "facebook.com/sharer", "twitter.com/intent",
                "linkedin.com/share", "whatsapp.com",
            )):
                continue
            if label.strip().lower() in ("share", "share this", "tweet"):
                continue
            score = 0
            if any(word in lowered for word in ("apply now", "apply online", "postuler")):
                score += 3
            if any(word in lowered for word in ("application form", "apply", "candidature")):
                score += 2
            if any(word in lowered for word in ("procedure", "guidance", "how to")):
                score -= 2
            candidates.append((score, absolute))
        for meta in soup.find_all(
            "meta", attrs={"http-equiv": re.compile("^refresh$", re.IGNORECASE)}
        ):
            content = meta.get("content", "")
            match = re.search(
                r"\burl\s*=\s*['\"]?([^;'\"\s]+)",
                content,
                flags=re.IGNORECASE,
            )
            if not match:
                continue
            absolute = urljoin(page_url, match.group(1))
            if (
                self._safe_http_url(absolute)
                and any(word in absolute.lower() for word in APPLICATION_WORDS)
            ):
                candidates.append((1, absolute))
        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0], reverse=True)
        return candidates[0][1]

    def _get_links(self, soup, base_url):
        links = []
        seen = set()
        candidates = []
        for a in soup.find_all("a", href=True):
            label = a.get_text(" ", strip=True)
            rel = " ".join(a.get("rel", [])).lower()
            if "next" in rel:
                label = label or "next page"
            candidates.append((label, a.get("href")))
        for loc in soup.find_all("loc"):
            candidates.append((loc.get_text(" ", strip=True), loc.get_text(" ", strip=True)))
        if soup.find(["rss", "feed", "urlset", "sitemapindex"]):
            for tag in soup.find_all("link"):
                candidates.append((
                    tag.get("title", "feed entry"),
                    tag.get("href") or tag.get_text(" ", strip=True),
                ))
        for tag in soup.find_all("link", href=True):
            rel = " ".join(tag.get("rel", [])).lower()
            kind = str(tag.get("type") or "").lower()
            if "alternate" in rel and ("rss" in kind or "atom" in kind):
                candidates.append((tag.get("title", "RSS feed"), tag.get("href")))
        for label, href in candidates:
            if not href:
                continue
            absolute = urljoin(base_url, href).split("#")[0]
            if not self._safe_http_url(absolute):
                continue
            if absolute in seen:
                continue
            seen.add(absolute)
            trusted = self._domain_is_trusted(absolute, base_url)
            if not trusted:
                self.report["external_links_discovered"] += 1
                if len(self.report["external_link_candidates"]) < 100:
                    self.report["external_link_candidates"].append({
                        "url": absolute,
                        "label": str(label or ""),
                        "trusted": False,
                    })
                if any(
                    word in (str(label or "") + " " + absolute).lower()
                    for word in APPLICATION_WORDS
                ):
                    if len(self.report["external_application_candidates"]) < 100:
                        self.report["external_application_candidates"].append({
                            "url": absolute,
                            "label": str(label or ""),
                        })
                continue
            parsed = urlparse(absolute)
            is_pdf = parsed.path.lower().endswith(".pdf")
            combined = (str(label or "") + " " + absolute).lower()
            path = parsed.path.lower()
            if any(part in path for part in NEGATIVE_URL_PARTS):
                self.report["rejection_reasons"]["lien de navigation exclu"] += 1
                continue
            relevant = (
                any(w in combined for w in SCHOLARSHIP_WORDS)
                or any(w in combined for w in APPLICATION_WORDS)
                or is_pdf
                or any(w in combined for w in (
                    "opportunit", "call", "news", "actualit", "archive",
                    "pagination", "page=", "next",
                ))
            )
            links.append((str(label or ""), absolute, relevant))
            if self._domain_is_trusted(absolute, base_url):
                if (urlparse(absolute).hostname or "").lower() != (
                    urlparse(base_url).hostname or ""
                ).lower():
                    self.report["trusted_external_links_discovered"] += 1
                else:
                    self.report["internal_links_discovered"] += 1
        links.sort(key=lambda item: (
            not item[2],
            not item[1].lower().endswith(".pdf"),
            item[0].lower(),
        ))
        self.report["links_discovered"] += len(links)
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
        if normalize_title(title) in (GENERIC_TITLES | GENERIC_HUB_TITLES) or \
                len((title or "").strip()) < 5:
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
                           soup, label, main_text=None, application_url=None,
                           source_document_url=None):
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
            application_url=application_url,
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
            normalize_title(title),
            str(normalized.get("academic_year") or ""),
        ])
        normalized["source_name"] = self.source["name"]
        normalized["official_source_url"] = url
        normalized["source_document_url"] = source_document_url
        normalized["last_verified_at"] = normalized.get("last_checked")
        normalized["application_open_date"] = normalized.get("opened_at")
        academic_year = normalized.get("academic_year")
        if academic_year:
            for candidate in (title, label, url, source_document_url or ""):
                match = re.search(
                    r"\b20\d{2}\s*[-_/]\s*20\d{2}\b",
                    str(candidate or ""),
                )
                if match:
                    advertised_year = re.sub(r"\s+", "", match.group(0))
                    advertised_year = advertised_year.replace("_", "-").replace("/", "-")
                    advertised_year = advertised_year.replace("–", "-")
                    normalized_year = academic_year.replace("/", "-").replace("–", "-")
                    if advertised_year != normalized_year:
                        normalized["source_conflicts"].append(
                            "Année %s dans le titre ou le nom du document, "
                            "contre %s dans le contenu officiel."
                            % (advertised_year, academic_year)
                        )
        nationality = self._nationality_hint(url, main)
        if nationality:
            normalized["eligible_countries"] = nationality
            normalized["mali_eligible"] = False
        return Scholarship(**normalized)

    @staticmethod
    def _read_pdf(content, ocr_language="eng"):
        from pypdf import PdfReader

        max_bytes = int(os.getenv("MAX_PDF_BYTES", str(50 * 1024 * 1024)))
        if len(content or b"") > max_bytes:
            raise RuntimeError("PDF supérieur à la taille maximale autorisée.")
        reader = PdfReader(BytesIO(content), strict=False)
        pages = []
        embedded_urls = []
        for page in reader.pages:
            pages.append(page.extract_text() or "")
            for annotation in page.get("/Annots", []):
                action = annotation.get_object().get("/A")
                if action:
                    action = action.get_object()
                if action and action.get("/URI"):
                    embedded_urls.append(str(action["/URI"]))
        needs_ocr = [
            index for index, page_text in enumerate(pages)
            if len(page_text.strip()) < 30
        ]
        if not needs_ocr:
            return "\n".join(pages).strip(), embedded_urls, False

        try:
            import pymupdf
            import pytesseract
            from PIL import Image
        except ImportError:
            raise RuntimeError(
                "OCR requis pour ce PDF, mais PyMuPDF, pytesseract ou Pillow manque."
            )

        if not shutil.which("tesseract"):
            configured_path = os.environ.get("TESSERACT_CMD")
            windows_path = os.path.join(
                os.environ.get("ProgramFiles", r"C:\Program Files"),
                "Tesseract-OCR",
                "tesseract.exe",
            )
            if configured_path and os.path.isfile(configured_path):
                pytesseract.pytesseract.tesseract_cmd = configured_path
            elif os.path.isfile(windows_path):
                pytesseract.pytesseract.tesseract_cmd = windows_path
        try:
            pytesseract.get_tesseract_version()
        except Exception as exc:
            raise RuntimeError(
                "OCR requis pour ce PDF, mais le moteur Tesseract est indisponible: %s"
                % exc
            ) from exc
        with pymupdf.open(stream=content, filetype="pdf") as document:
            if len(document) != len(pages):
                raise RuntimeError("Nombre de pages PDF incohérent entre lecteurs.")
            for index in needs_ocr:
                page = document[index]
                pixmap = page.get_pixmap(
                    matrix=pymupdf.Matrix(2, 2), alpha=False
                )
                image = Image.frombytes(
                    "RGB", [pixmap.width, pixmap.height], pixmap.samples
                )
                ocr_text = pytesseract.image_to_string(
                    image, lang=ocr_language
                ).strip()
                if ocr_text:
                    pages[index] = "\n".join(
                        part for part in (pages[index].strip(), ocr_text)
                        if part
                    )
        return "\n".join(pages).strip(), embedded_urls, True

    @staticmethod
    def _read_document(content, extension):
        max_bytes = int(os.getenv("MAX_DOCUMENT_BYTES", str(50 * 1024 * 1024)))
        if len(content or b"") > max_bytes:
            raise RuntimeError("Document supérieur à la taille maximale autorisée.")
        if extension == ".ics":
            text = content.decode("utf-8-sig", errors="replace")
            return text, []
        if extension not in (".docx", ".xlsx"):
            raise ValueError("Format de document non pris en charge.")

        with zipfile.ZipFile(BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 1000 or sum(item.file_size for item in entries) > max_bytes:
                raise RuntimeError("Archive documentaire trop volumineuse.")
            if any(
                item.compress_size == 0 and item.file_size > 0
                or item.compress_size > 0
                and item.file_size / item.compress_size > 200
                for item in entries
            ):
                raise RuntimeError("Ratio de compression documentaire excessif.")

            urls = []
            text_parts = []
            if extension == ".docx":
                document = ElementTree.fromstring(
                    archive.read("word/document.xml")
                )
                text_parts.extend(
                    node.text or ""
                    for node in document.iter()
                    if node.tag.endswith("}t")
                )
                relationship_names = [
                    name for name in archive.namelist()
                    if name.endswith(".rels")
                    and name.startswith("word/")
                ]
                for name in relationship_names:
                    root = ElementTree.fromstring(archive.read(name))
                    urls.extend(
                        relation.attrib["Target"]
                        for relation in root
                        if relation.attrib.get("TargetMode") == "External"
                        and relation.attrib.get("Target", "").startswith(
                            ("http://", "https://")
                        )
                    )
            else:
                shared_strings = []
                if "xl/sharedStrings.xml" in archive.namelist():
                    root = ElementTree.fromstring(
                        archive.read("xl/sharedStrings.xml")
                    )
                    shared_strings = [
                        "".join(node.text or "" for node in item.iter()
                                if node.tag.endswith("}t"))
                        for item in root
                    ]
                for name in archive.namelist():
                    if not name.startswith("xl/worksheets/") or not name.endswith(".xml"):
                        continue
                    root = ElementTree.fromstring(archive.read(name))
                    for cell in root.iter():
                        if not cell.tag.endswith("}c"):
                            continue
                        value = next(
                            (child for child in cell if child.tag.endswith("}v")),
                            None,
                        )
                        if value is not None and value.text:
                            if cell.attrib.get("t") == "s":
                                try:
                                    text_parts.append(
                                        shared_strings[int(value.text)]
                                    )
                                except (IndexError, ValueError):
                                    continue
                            else:
                                text_parts.append(value.text)
                        text_parts.extend(
                            node.text or ""
                            for node in cell.iter()
                            if node.tag.endswith("}t")
                        )
                for name in archive.namelist():
                    if not name.startswith("xl/worksheets/_rels/") or not name.endswith(".rels"):
                        continue
                    root = ElementTree.fromstring(archive.read(name))
                    urls.extend(
                        relation.attrib["Target"]
                        for relation in root
                        if relation.attrib.get("TargetMode") == "External"
                        and relation.attrib.get("Target", "").startswith(
                            ("http://", "https://")
                        )
                    )
            return "\n".join(part for part in text_parts if part.strip()), urls

    def _examine_document(self, url, source_url, label, depth, parent_url):
        extension = os.path.splitext(urlparse(url).path)[1].lower()
        self.report["documents_detected"] += 1
        try:
            result = self.fetcher.fetch(url, render_js=False)
            if result.status_code and result.status_code >= 400:
                raise RuntimeError(
                    "HTTP %s lors du téléchargement du document"
                    % result.status_code
                )
            final_url = result.final_url or url
            redirect_allowed = (
                self._safe_http_url(final_url)
                and self._domain_is_trusted(final_url, source_url)
            )
            if final_url != url:
                self.report["redirects"].append({
                    "requested_url": url,
                    "final_url": final_url,
                    "allowed": redirect_allowed,
                })
            if not redirect_allowed:
                self.report["redirects_blocked"] += 1
                raise RuntimeError(
                    "Redirection document vers une destination non autorisée."
                )
            self.report["page_trace"].append({
                "requested_url": url,
                "final_url": final_url,
                "parent_url": parent_url,
                "depth": depth,
                "status": result.status_code,
                "status_class": result.status_class,
                "content_type": getattr(result, "content_type", None),
                "document_type": extension.lstrip("."),
            })
            text, document_urls = self._read_document(
                result.content or b"", extension
            )
        except Exception as exc:
            self.report["document_failed"] += 1
            reason = "document illisible (%s: %s)" % (type(exc).__name__, exc)
            self._reject(url, reason)
            self.report["errors"].append({"url": url, "error": reason})
            return None, []

        if not text.strip():
            self.report["document_failed"] += 1
            self._reject(url, "document sans texte extractible")
            return None, []
        self.report["documents_read"] += 1
        soup = BeautifulSoup(
            "<html><body><h1>%s</h1></body></html>"
            % (label or basename(urlparse(url).path)),
            "html.parser",
        )
        title = label or basename(urlparse(url).path).rsplit(".", 1)[0]
        score, positives, negatives, informational = self._score_page(
            soup, text, title, url, label
        )
        if not should_accept(score, informational, title, label, text):
            self._reject(
                url, "document ne contient pas une opportunité vérifiable",
                positives, negatives,
            )
            return None, []
        application_url = next(
            (
                candidate for candidate in document_urls
                if any(word in candidate.lower() for word in APPLICATION_WORDS)
            ),
            None,
        )
        scholarship = self._build_scholarship(
            title=title,
            url=parent_url or url,
            source_url=source_url,
            text=text,
            soup=soup,
            label=label,
            main_text=text,
            application_url=application_url,
            source_document_url=result.final_url,
        )
        self.report["accepted_pages"] += 1
        self.report["accepted_details"].append({
            "title": scholarship.title,
            "url": result.final_url,
            "score": score,
            "positives": positives,
            "negatives": negatives,
        })
        links = [
            ("Document link", link, True)
            for link in document_urls
            if self._safe_http_url(link)
            and self._domain_is_trusted(link, source_url)
        ]
        return scholarship, links

    def _examine_pdf(self, url, source_url, label, depth, parent_url, result=None):
        self.report["pdf_detected"] += 1
        try:
            if result is None:
                result = self.fetcher.fetch(url, render_js=False)
            if result.status_code and result.status_code >= 400:
                raise RuntimeError(
                    "HTTP %s lors du téléchargement du PDF" % result.status_code
                )
            final_url = result.final_url or url
            redirect_allowed = (
                self._safe_http_url(final_url)
                and self._domain_is_trusted(final_url, source_url)
            )
            if final_url != url:
                self.report["redirects"].append({
                    "requested_url": url,
                    "final_url": final_url,
                    "allowed": redirect_allowed,
                })
            if not redirect_allowed:
                self.report["redirects_blocked"] += 1
                raise RuntimeError("Redirection PDF vers une destination non autorisée.")
            if depth == 0 and not any(
                item.get("url") == url for item in self.report["root_results"]
            ):
                self.report["root_status"] = result.status_code
                self.report["root_status_class"] = result.status_class
                self.report["root_results"].append({
                    "url": url,
                    "status": result.status_code,
                    "final_url": final_url,
                    "status_class": result.status_class,
                })
            if not any(
                item.get("requested_url") == url
                for item in self.report["page_trace"]
            ):
                self.report["page_trace"].append({
                    "requested_url": url,
                    "final_url": final_url,
                    "parent_url": parent_url,
                    "depth": depth,
                    "status": result.status_code,
                    "status_class": result.status_class,
                    "content_type": getattr(result, "content_type", None),
                    "document_type": "pdf",
                })
            language_hint = (url + " " + str(label or "")).lower()
            ocr_language = (
                "chi_sim+eng"
                if any(term in language_hint for term in ("china", "chine", "chinese"))
                else "eng"
            )
            text, embedded_urls, ocr_attempted = self._read_pdf(
                result.content, ocr_language=ocr_language
            )
        except Exception as exc:
            reason = "PDF illisible (%s: %s)" % (type(exc).__name__, exc)
            if "OCR requis" in str(exc):
                self.report["ocr_needed"] += 1
            self._reject(url, reason)
            self.report["errors"].append({"url": url, "error": reason})
            if depth == 0:
                self.report["root_results"].append({
                    "url": url,
                    "status": None,
                    "final_url": None,
                    "status_class": "pdf_error",
                })
            return None, []

        if ocr_attempted:
            self.report["ocr_needed"] += 1
        if not text:
            self._reject(url, "PDF sans texte extractible (OCR indisponible ou sans résultat)")
            return None, []
        self.report["pdf_read"] += 1
        parent_years = re.findall(
            r"\b20\d{2}[-_/]20\d{2}\b", parent_url or ""
        )
        document_years = re.findall(
            r"\b20\d{2}[-_/]20\d{2}\b", urlparse(url).path
        )
        for parent_year in parent_years:
            normalized_parent_year = parent_year.replace("_", "-").replace("/", "-")
            for document_year in document_years:
                normalized_document_year = document_year.replace("_", "-").replace("/", "-")
                if normalized_parent_year != normalized_document_year:
                    self.report["document_conflicts"].append({
                        "parent_url": parent_url,
                        "document_url": result.final_url,
                        "message": (
                            "Année %s dans l'annonce officielle, contre %s "
                            "dans le nom du PDF lié."
                            % (normalized_parent_year, normalized_document_year)
                        ),
                    })
        soup = BeautifulSoup(
            "<html><body><h1>%s</h1></body></html>"
            % (label or basename(urlparse(url).path)),
            "html.parser",
        )
        title = label or basename(urlparse(url).path).rsplit(".", 1)[0]
        score, positives, negatives, informational = self._score_page(
            soup, text, title, url, label
        )
        if not should_accept(score, informational, title, label, text):
            self._reject(
                url, "PDF ne contient pas une opportunité vérifiable",
                positives, negatives,
            )
            return None, []

        application_url = next(
            (
                candidate for candidate in embedded_urls
                if any(word in candidate.lower() for word in APPLICATION_WORDS)
            ),
            None,
        )
        scholarship = self._build_scholarship(
            title=title,
            url=parent_url or url,
            source_url=source_url,
            text=text,
            soup=soup,
            label=label,
            main_text=text,
            application_url=application_url,
            source_document_url=result.final_url,
        )
        self.report["accepted_pages"] += 1
        self.report["accepted_details"].append({
            "title": scholarship.title,
            "url": result.final_url,
            "score": score,
            "positives": positives,
            "negatives": negatives,
        })
        return scholarship, []

    def _examine(self, url, source_url, label, depth, parent_url=None):
        if self.deadline_check():
            self.report["notes"].append("arrêt: timeout global atteint")
            self.report["bounds"]["limit_reached"] = True
            return None, []
        if not self._safe_http_url(url):
            self._reject(url, "URL non HTTP(S) ou destination non publique")
            return None, []
        self.report["pages_examined"] += 1
        self.report["bounds"]["depth_reached"] = max(
            self.report["bounds"]["depth_reached"], depth
        )
        if urlparse(url).path.lower().endswith(".pdf"):
            return self._examine_pdf(url, source_url, label, depth, parent_url)
        if urlparse(url).path.lower().endswith(
            (".docx", ".ics", ".xlsx")
        ):
            return self._examine_document(
                url, source_url, label, depth, parent_url
            )
        if urlparse(url).path.lower().endswith((".doc", ".zip")):
            self.report["documents_unsupported"] += 1
            self._reject(url, "format de document non pris en charge")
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
            if depth == 0:
                self.report["root_results"].append({
                    "url": url,
                    "status": None,
                    "final_url": None,
                    "status_class": getattr(exc, "status_class", "source_instable"),
                })
            if getattr(exc, "status_class", None):
                self.report["source_status"] = exc.status_class
            elif depth == 0:
                self.report["source_status"] = "source_instable"
            return None, []

        if depth == 0 and self.report["root_status"] is None:
            self.report["root_status"] = result.status_code
            self.report["root_status_class"] = result.status_class
        if depth == 0:
            self.report["root_results"].append({
                "url": url,
                "status": result.status_code,
                "final_url": result.final_url,
                "status_class": result.status_class,
            })
        self.report["page_trace"].append({
            "requested_url": url,
            "final_url": result.final_url or url,
            "parent_url": parent_url,
            "depth": depth,
            "status": result.status_code,
            "status_class": result.status_class,
            "content_type": getattr(result, "content_type", None),
            "browser_used": bool(getattr(result, "browser_used", False)),
        })
        if getattr(result, "browser_used", False):
            self.report["browser_rendered"] += 1
        if getattr(result, "browser_error", None) and result.html:
            self.report["browser_fallbacks"] += 1
        if getattr(result, "browser_error", None):
            self.report["errors"].append({
                "url": url,
                "error": result.browser_error,
            })
            self.report["notes"].append(result.browser_error)

        if result.status_code and result.status_code >= 400 or \
                result.status_class in ("robots_interdit", "source_bloquee",
                                        "source_indisponible", "source_instable"):
            reason = "statut source %s (%s)" % (
                result.status_code or "robots", result.status_class
            )
            self._reject(url, reason)
            self.report["source_status"] = result.status_class
            return None, []

        final_url = result.final_url or url
        if not self._safe_http_url(final_url):
            self.report["redirects_blocked"] += 1
            reason = "redirection vers une destination non publique"
            self._reject(url, reason)
            self.report["errors"].append({"url": url, "error": reason})
            return None, []
        if final_url != url:
            self.report["redirects"].append({
                "requested_url": url,
                "final_url": final_url,
                "allowed": self._domain_is_trusted(final_url, source_url),
            })
        if not self._domain_is_trusted(final_url, source_url):
            self.report["redirects_blocked"] += 1
            reason = "redirection hors du domaine de la source"
            self._reject(url, reason)
            return None, []

        if (
            "application/pdf" in str(getattr(result, "content_type", "")).lower()
            or getattr(result, "content", b"").startswith(b"%PDF")
        ):
            return self._examine_pdf(
                url, source_url, label, depth, parent_url, result=result
            )

        soup = BeautifulSoup(result.html, "html.parser")
        text = self._clean_text(soup)
        title = self._extract_title(soup, label or self.source["name"])
        links = self._get_links(soup, final_url)
        for sitemap_url in (result.robots or {}).get("sitemaps", []):
            links.append(("Sitemap", sitemap_url, True))

        if self._is_hub_page(final_url, title):
            self.report["pages_hub"] += 1
            self.report["notes"].append(
                "page hub utilisée pour la découverte : " + final_url
            )
            return None, links

        main_text = self._main_text(soup)
        if (
            self.source["id"] == "world-bank"
            and "eligible" in title.lower()
            and any(word in title.lower() for word in ("country", "countries"))
            and "jjwbgsp" in (title + " " + url).lower()
            and re.search(r"\bmali\b", main_text, flags=re.IGNORECASE)
        ):
            self.report["mali_eligibility_evidence"].append({
                "url": result.final_url,
                "title": title,
                "eligible_country": "Mali",
            })
        score, positives, negatives, informational = self._score_page(
            soup, text, title, final_url, label
        )

        accepted = should_accept(score, informational, title, label, main_text)
        if not accepted:
            reason = _rejection_reason(
                score, informational, title, main_text
            )
            self._reject(url, reason, positives, negatives)
            self.report["supporting_pages"].append({
                "url": final_url,
                "title": title,
                "parent_url": parent_url,
                "reason": reason,
            })
            return None, links

        scholarship = self._build_scholarship(
            title=title,
            url=final_url,
            source_url=source_url,
            text=text,
            soup=soup,
            label=label,
            main_text=main_text,
            application_url=self._extract_application_url(soup, final_url),
        )
        self.report["accepted_pages"] += 1
        self.report["accepted_details"].append({
            "title": scholarship.title,
            "url": final_url,
            "score": score,
            "positives": positives,
            "negatives": negatives,
        })
        return scholarship, links

    def collect(self):
        scholarships = []
        seed_urls = self.source.get("seed_urls") or [self.source["url"]]
        queue = [(url, 0, "", url, None) for url in seed_urls]
        visited = set()
        children_examined = 0

        while queue:
            if self.deadline_check():
                self.report["notes"].append("arrêt: timeout global atteint")
                self.report["bounds"]["limit_reached"] = True
                break
            url, depth, label, source_url, parent_url = queue.pop(0)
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
                url, source_url, label, depth, parent_url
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

            for child_label, child_url, relevant in links:
                if depth > 0 and not relevant:
                    continue
                if child_url.split("#")[0] not in visited:
                    queue.append(
                        (child_url, depth + 1, child_label, source_url, url)
                    )

        if self.report["mali_eligibility_evidence"]:
            for scholarship in scholarships:
                combined = (
                    (scholarship.title or "")
                    + " "
                    + (scholarship.official_source_url or "")
                ).lower()
                if (
                    "japanese nationals" not in combined
                    and "jj/wbgsp" in combined
                    and scholarship.mali_eligible is None
                ):
                    scholarship.mali_eligible = True
                    scholarship.eligible_countries = (
                        "Mali is listed in the official 2027 JJ/WBGSP "
                        "eligible-country list."
                    )

        for conflict in self.report["document_conflicts"]:
            for scholarship in scholarships:
                if scholarship.official_source_url == conflict["parent_url"]:
                    scholarship.source_document_url = conflict["document_url"]
                    scholarship.source_conflicts.append(conflict["message"])

        return scholarships
