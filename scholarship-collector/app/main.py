import argparse
import json
import os
import platform
import re
import sys
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from bs4 import BeautifulSoup

from app.collectors.generic import GenericCollector, should_accept
from app.config.settings import settings
from app.config.sources import SOURCES
from app.firebase.firestore import FirestoreService, writes_allowed
from app.services.deduplicator import Deduplicator
from app.services.fetcher import Fetcher
from app.services.identity import legacy_deduplicator_id, normalize_title
from app.services.validator import Validator
from app.utils.logging import setup_logging

logger = setup_logging()

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REPORTS_DIR = os.environ.get(
    "LUMESYS_REPORTS_DIR", os.path.join(PROJECT_ROOT, "reports")
)
RUNS_DIR = os.path.join(REPORTS_DIR, "runs")
REGISTRY_PATH = os.path.join(REPORTS_DIR, "registry.json")
OUTPUT_DIR = os.path.join(os.getcwd(), "dry-run")
CURRENT_RUN_ID = None


def _timestamp():
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _opportunity_base_key(scholarship):
    fields = (
        normalize_title(str(scholarship.title or "")),
        normalize_title(str(scholarship.organization or "")),
        normalize_title(str(scholarship.academic_year or "")),
        normalize_title(str(
            scholarship.host_country or scholarship.target_country or ""
        )),
        normalize_title(str(scholarship.funding_country or "")),
        normalize_title(" ".join(scholarship.level or [])),
    )
    return "|".join(fields)


def _is_publishable(scholarship, valid):
    return (
        valid
        and scholarship.status == "open"
        and not scholarship.source_conflicts
    )


def _normalized_conflict_value(value):
    if isinstance(value, bool):
        return value
    if isinstance(value, (list, tuple, set)):
        return tuple(sorted(normalize_title(str(item)) for item in value))
    return normalize_title(str(value or ""))


def _redact_sensitive(value):
    sensitive_key = re.compile(
        r"(token|secret|password|credential|api[_-]?key|authorization)",
        flags=re.IGNORECASE,
    )
    sensitive_query = re.compile(
        r"(token|secret|password|key|auth|credential|signature)",
        flags=re.IGNORECASE,
    )
    if isinstance(value, dict):
        return {
            key: (
                "[REDACTED]" if sensitive_key.search(str(key))
                else _redact_sensitive(item)
            )
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_sensitive(item) for item in value]
    if isinstance(value, str):
        def redact_url(match):
            raw_url = match.group(0)
            suffix = ""
            while raw_url and raw_url[-1] in ".,);":
                suffix = raw_url[-1] + suffix
                raw_url = raw_url[:-1]
            try:
                parsed = urlparse(raw_url)
                host = parsed.hostname or ""
                port = parsed.port
            except ValueError:
                return "[REDACTED URL]" + suffix
            if ":" in host and not host.startswith("["):
                host = "[%s]" % host
            if port:
                host = "%s:%s" % (host, port)
            query = [
                (key, "[REDACTED]" if sensitive_query.search(key) else item)
                for key, item in parse_qsl(
                    parsed.query, keep_blank_values=True
                )
            ]
            return urlunparse(parsed._replace(
                netloc=host,
                query=urlencode(query),
            )) + suffix

        redacted = re.sub(
            r"https?://[^\s<>\"']+",
            redact_url,
            value,
            flags=re.IGNORECASE,
        )
        redacted = re.sub(
            r"(?i)\b(token|secret|password|credential|api[_-]?key)"
            r"(\s*[=:]\s*)([^&\s,;]+)",
            r"\1\2[REDACTED]",
            redacted,
        )
        return re.sub(
            r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*",
            r"\1[REDACTED]",
            redacted,
        )
    return value


def _atomic_json_write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary_path = "%s.%s.tmp" % (path, uuid.uuid4().hex)
    try:
        with open(temporary_path, "w", encoding="utf-8") as handle:
            json.dump(
                _redact_sensitive(data), handle, ensure_ascii=False, indent=2
            )
        os.replace(temporary_path, path)
    finally:
        if os.path.exists(temporary_path):
            os.remove(temporary_path)


def _write_run_reports(report, run_id):
    json_path = os.path.join(RUNS_DIR, "%s.json" % run_id)
    markdown_path = os.path.join(RUNS_DIR, "%s.md" % run_id)
    _atomic_json_write(json_path, report)
    summary = [
        "# Rapport de collecte",
        "",
        "- Run : `%s`" % run_id,
        "- Mode : %s" % report.get("mode", "inconnu"),
        "- Sources configurées : %s" % report.get("sources_configured", 0),
        "- Pages examinées : %s" % report.get("pages_examined", 0),
        "- Opportunités détectées : %s" % report.get("offers_detected", 0),
        "- Opportunités ouvertes : %s" % report.get("offers_valid", 0),
        "- Erreurs de sources : %s" % report.get("sources_in_error", 0),
        "",
    ]
    os.makedirs(RUNS_DIR, exist_ok=True)
    with open(markdown_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(summary))
    _atomic_json_write(os.path.join(REPORTS_DIR, "latest.json"), report)
    with open(os.path.join(REPORTS_DIR, "latest.md"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(summary))


def _progress_path(run_id):
    return os.path.join(RUNS_DIR, "%s.progress.json" % run_id)


def _write_progress_snapshot(run_id, progress):
    _atomic_json_write(_progress_path(run_id), progress)


def _read_progress_snapshot(run_id):
    if not run_id:
        return {}
    path = _progress_path(run_id)
    try:
        with open(path, "r", encoding="utf-8") as handle:
            snapshot = json.load(handle)
    except FileNotFoundError:
        return {}
    if not isinstance(snapshot, dict):
        raise ValueError("Le point de contrôle doit contenir un objet JSON.")
    return snapshot


def _remove_progress_snapshot(run_id):
    if not run_id:
        return
    path = _progress_path(run_id)
    if os.path.isfile(path):
        os.remove(path)


def _write_terminal_report(status, error=None, mode="local"):
    run_id = CURRENT_RUN_ID or "%s-%s" % (status, _timestamp())
    report = _read_progress_snapshot(CURRENT_RUN_ID)
    report.update({
        "run_id": run_id,
        "mode": report.get("mode", mode),
        "status": status,
        "finished_at_utc": datetime.now(timezone.utc).isoformat(),
    })
    if error is not None:
        report["error"] = "%s: %s" % (type(error).__name__, error)
    _write_run_reports(report, run_id)
    _remove_progress_snapshot(CURRENT_RUN_ID)


def _update_internal_registry(scholarships, run_id, now=None):
    os.makedirs(REPORTS_DIR, exist_ok=True)
    try:
        with open(REGISTRY_PATH, "r", encoding="utf-8") as handle:
            registry = json.load(handle)
    except FileNotFoundError:
        registry = {}
    if not isinstance(registry, dict):
        raise ValueError("Le registre local doit contenir un objet JSON.")
    timestamp = now or datetime.now(timezone.utc).isoformat()
    for candidate in scholarships:
        if isinstance(candidate, tuple) and len(candidate) == 2:
            scholarship, valid = candidate
        else:
            scholarship, valid = candidate, False
        key = _opportunity_base_key(scholarship)
        record = registry.setdefault(key, {
            "first_detected_at": timestamp,
            "runs": [],
            "status_history": [],
        })
        record["last_detected_at"] = timestamp
        if run_id not in record["runs"]:
            record["runs"].append(run_id)
        status = scholarship.status or "unknown"
        if not record["status_history"] or record["status_history"][-1]["status"] != status:
            record["status_history"].append({
                "status": status,
                "observed_at": timestamp,
            })
        record.update({
            "title": scholarship.title,
            "organization": scholarship.organization,
            "source_id": scholarship.source_id,
            "status": scholarship.status,
            "academic_year": scholarship.academic_year,
            "eligible_countries": scholarship.eligible_countries,
            "official_source_url": scholarship.official_source_url,
            "source_document_url": scholarship.source_document_url,
            "application_url": scholarship.application_url,
            "deadline": scholarship.deadline,
            "mali_eligible": scholarship.mali_eligible,
            "source_conflicts": scholarship.source_conflicts,
            "related_sources": scholarship.related_sources,
            "last_verified_at": scholarship.last_verified_at,
            "verification_status": (
                "verified"
                if valid
                and scholarship.status in ("open", "upcoming")
                and not scholarship.source_conflicts
                else "partially_verified"
            ),
        })
    _atomic_json_write(REGISTRY_PATH, registry)
    return registry


def _source_report(source, collector, detected, valid, duplicates, invalid,
                   non_open):
    reasons = collector.report["rejection_reasons"]
    top_reasons = dict(Counter(reasons).most_common(8))
    robots = collector.report.get("robots", {})
    return {
        "id": source.get("id"),
        "name": source["name"],
        "url": source["url"],
        "priority": source.get("priority", 2),
        "time_budget_seconds": source.get(
            "time_budget_seconds",
            os.getenv("SOURCE_TIMEOUT_SECONDS", "240"),
        ),
        "retrieval_status": collector.report.get("source_status", "ok"),
        "root_status": collector.report.get("root_status"),
        "root_results": collector.report.get("root_results", []),
        "pages_examined": collector.report["pages_examined"],
        "pages_hub": collector.report["pages_hub"],
        "links_discovered": collector.report["links_discovered"],
        "internal_links_discovered": collector.report.get("internal_links_discovered", 0),
        "external_links_discovered": collector.report.get("external_links_discovered", 0),
        "trusted_external_links_discovered": collector.report.get(
            "trusted_external_links_discovered", 0
        ),
        "external_link_candidates": collector.report.get("external_link_candidates", []),
        "external_application_candidates": collector.report.get(
            "external_application_candidates", []
        ),
        "pdf_detected": collector.report["pdf_detected"],
        "pdf_read": collector.report["pdf_read"],
        "ocr_needed": collector.report["ocr_needed"],
        "browser_rendered": collector.report["browser_rendered"],
        "browser_fallbacks": collector.report.get("browser_fallbacks", 0),
        "documents_detected": collector.report.get("documents_detected", 0),
        "documents_read": collector.report.get("documents_read", 0),
        "document_failed": collector.report.get("document_failed", 0),
        "documents_unsupported": collector.report.get("documents_unsupported", 0),
        "redirects": collector.report.get("redirects", []),
        "redirects_blocked": collector.report.get("redirects_blocked", 0),
        "page_trace": collector.report.get("page_trace", []),
        "supporting_pages": collector.report.get("supporting_pages", []),
        "accepted_details": collector.report["accepted_details"],
        "document_conflicts": collector.report.get("document_conflicts", []),
        "offers_detected": detected,
        "offers_valid": valid,
        "offers_non_open": non_open,
        "duplicates": duplicates,
        "offers_invalid": invalid,
        "pages_rejected": len(collector.report["rejected_pages"]),
        "rejection_reasons": top_reasons,
        "rejected_page_samples": collector.report["rejected_pages"][:5],
        "errors": collector.report["errors"][:10],
        "notes": collector.report["notes"],
        "robots_txt": {
            "consulted": robots.get("consulted", False),
            "available": robots.get("available", False),
            "allowed": robots.get("allowed", True),
            "note": robots.get("note", "non consulté"),
            "respected": (
                not robots or bool(robots.get("allowed", True))
            ),
        },
        "requires_browser": bool(source.get("requires_browser")),
        "bounds": collector.report["bounds"],
    }


def _classify_dump(dump_docs):
    """Applique le classificateur au dump historique, sans réseau."""
    source = {
        "id": "dump", "name": "dump historique", "url": "",
        "country": None,
    }
    collector = GenericCollector(source, None)
    counts = Counter()
    for doc in dump_docs:
        title = str(doc.get("title") or "")
        description = str(doc.get("description") or "")
        url = str(doc.get("application_url") or doc.get("source_url") or "")
        if not title and not description:
            counts["non_classifiable"] += 1
            continue
        soup = BeautifulSoup(description, "html.parser")
        text = soup.get_text(" ", strip=True) or description
        score, positives, negatives, informational = collector._score_page(
            soup, text, title, url, ""
        )
        accepted = should_accept(score, informational, title, "", text)
        counts["opportunite" if accepted else "page_informative"] += 1
    return dict(counts)


def _collect_source(source, deadline):
    configured_budget = source.get(
        "time_budget_seconds",
        os.getenv("SOURCE_TIMEOUT_SECONDS", "240"),
    )
    try:
        source_deadline = min(
            deadline, time.monotonic() + max(1.0, float(configured_budget))
        )
    except (TypeError, ValueError) as error:
        raise ValueError(
            "time_budget_seconds invalide pour la source %s: %r"
            % (source.get("id"), configured_budget)
        ) from error
    collector = GenericCollector(
        source,
        Fetcher(),
        deadline_check=lambda: time.monotonic() >= source_deadline,
    )
    try:
        return collector, collector.collect(), None
    except Exception as error:
        return collector, [], {
            "name": source["name"],
            "error": "%s: %s" % (type(error).__name__, error),
        }


def run(dry_run=True, mode=None):
    global CURRENT_RUN_ID
    mode = mode or ("local" if dry_run else "online")
    if mode not in ("local", "online", "hybrid"):
        raise ValueError("Mode inconnu : %s" % mode)
    if mode == "local" and not dry_run:
        raise ValueError("Le mode local interdit les écritures de production.")
    started = time.perf_counter()
    started_at = datetime.now(timezone.utc)
    run_id = "%s-%s" % (_timestamp(), uuid.uuid4().hex[:8])
    CURRENT_RUN_ID = run_id
    deadline = time.monotonic() + settings.GLOBAL_TIMEOUT_SECONDS

    logger.info("==========================================")
    logger.info("LUMESYS SCHOLARSHIP COLLECTOR")
    logger.info("Mode : %s", "DRY-RUN (aucune écriture)" if dry_run else "REEL")
    logger.info("Sources configurees : %s", len(SOURCES))
    logger.info("==========================================")

    validator = Validator()
    deduplicator = Deduplicator()

    dump_path = settings.HISTORICAL_DUMP
    dump_docs = []
    if dry_run and os.path.isfile(dump_path):
        firestore = FirestoreService.from_snapshot(dump_path)
        with open(dump_path, "r", encoding="utf-8") as handle:
            dump_docs = json.load(handle)
        logger.info("Comparaison hors ligne avec le dump local : %s", dump_path)
    elif dry_run:
        firestore = FirestoreService.offline_empty()
        logger.warning("Dump historique introuvable : compatibilité non mesurable")
    else:
        firestore = FirestoreService()

    total_found = 0
    total_valid = []
    total_upcoming = []
    total_non_open_offers = []
    registry_candidates = []
    all_candidates = []
    total_non_open = 0
    total_rejected = 0
    source_errors = []
    source_reports = []

    source_order = {source["id"]: index for index, source in enumerate(SOURCES)}
    enabled_sources = []
    for source in SOURCES:
        if source.get("disabled"):
            reason = source.get("disabled_reason", "source désactivée")
            logger.warning("%s : source désactivée (%s)", source["name"], reason)
            source_errors.append({"name": source["name"], "error": reason})
            source_reports.append({
                "id": source.get("id"),
                "name": source["name"],
                "url": source["url"],
                "priority": source.get("priority", 2),
                "time_budget_seconds": source.get(
                    "time_budget_seconds",
                    os.getenv("SOURCE_TIMEOUT_SECONDS", "240"),
                ),
                "retrieval_status": "source_desactivee",
                "root_status": None,
                "root_results": [],
                "pages_examined": 0,
                "pages_hub": 0,
                "accepted_details": [],
                "offers_detected": 0,
                "offers_valid": 0,
                "offers_non_open": 0,
                "duplicates": 0,
                "offers_invalid": 0,
                "pages_rejected": 0,
                "rejection_reasons": {},
                "rejected_page_samples": [],
                "errors": [],
                "notes": [reason],
                "robots_txt": {
                    "consulted": False, "available": False, "allowed": False,
                    "note": "non consulté (source désactivée)", "respected": True,
                },
                "requires_browser": False,
                "bounds": {},
            })
            continue
        enabled_sources.append(source)

    def priority(source):
        try:
            return float(source.get("priority", 2))
        except (TypeError, ValueError) as error:
            raise ValueError(
                "Priorité invalide pour la source %s: %r"
                % (source.get("id"), source.get("priority"))
            ) from error

    enabled_sources.sort(key=priority)
    max_workers = max(1, settings.SOURCE_WORKERS)
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = {
            executor.submit(_collect_source, source, deadline): source
            for source in enabled_sources
        }
        for future in as_completed(futures):
            source = futures[future]
            logger.info(
                "[%s/%s] Résultat : %s",
                source_order[source["id"]] + 1, len(SOURCES), source["name"],
            )
            try:
                collector, scholarships, error = future.result()
            except Exception as error:
                collector = GenericCollector(
                    source, None,
                    deadline_check=lambda: time.monotonic() >= deadline,
                )
                scholarships = []
                error = {
                    "name": source["name"],
                    "error": "%s: %s" % (type(error).__name__, error),
                }
            if error:
                source_errors.append(error)
                logger.error("%s : %s", source["name"], error["error"])

            source_detected = len(scholarships)
            source_valid = 0
            source_invalid = 0
            source_non_open = 0
            total_found += source_detected
            for scholarship in scholarships:
                valid, errors = validator.validate(scholarship)
                registry_candidates.append((scholarship, valid))
                all_candidates.append((source, scholarship, valid))
                if _is_publishable(scholarship, valid):
                    source_valid += 1
                    total_valid.append((source, scholarship))
                elif valid and scholarship.status == "upcoming":
                    source_non_open += 1
                    total_non_open += 1
                    total_upcoming.append((source, scholarship))
                    total_non_open_offers.append((source, scholarship))
                elif (
                    valid
                    and scholarship.status == "open"
                    and scholarship.source_conflicts
                ):
                    source_non_open += 1
                elif valid:
                    source_non_open += 1
                    total_non_open += 1
                    total_non_open_offers.append((source, scholarship))
                elif scholarship.status == "open" and scholarship.source_conflicts:
                    source_non_open += 1
                    total_non_open += 1
                    total_non_open_offers.append((source, scholarship))
                elif scholarship.status == "expired":
                    source_non_open += 1
                    total_non_open += 1
                    total_non_open_offers.append((source, scholarship))
                else:
                    source_invalid += 1
                    total_rejected += 1
                    logger.warning(
                        "Offre rejetee : %s | %s", scholarship.title, errors
                    )

            identifiers = [
                deduplicator.make_id(scholarship)
                for src, scholarship in total_valid if src["id"] == source["id"]
            ]
            duplicates = len(identifiers) - len(set(identifiers))
            source_reports.append(
                _source_report(
                    source, collector, source_detected,
                    source_valid, duplicates, source_invalid, source_non_open,
                )
            )
            _write_progress_snapshot(run_id, {
                "run_id": run_id,
                "mode": mode,
                "status": "in_progress",
                "started_at_utc": started_at.isoformat(),
                "completed_sources": len(source_reports),
                "offers_detected": total_found,
                "offers_valid": len(total_valid),
                "offers_non_open": total_non_open,
                "offers_rejected": total_rejected,
                "source_errors": source_errors,
                "per_source": source_reports,
                "registry_candidates": [
                    {
                        "title": item.title,
                        "status": item.status,
                        "source_id": item.source_id,
                        "official_source_url": item.official_source_url,
                    }
                    for item, _valid in registry_candidates
                ],
            })
            logger.info(
                "%s : detectees=%s validees=%s pages=%s",
                source["name"], source_detected, source_valid,
                collector.report["pages_examined"],
            )

    source_order_by_name = {
        source["name"]: index for index, source in enumerate(SOURCES)
    }
    source_reports.sort(
        key=lambda item: source_order_by_name.get(item["name"], len(SOURCES))
    )
    accepted_lookup = {}
    for report_item in source_reports:
        for detail in report_item.get("accepted_details", []):
            accepted_lookup[detail["url"]] = detail

    # Consolidation sémantique : plusieurs URL d'un même programme ne
    # produisent qu'une opportunité canonique ; les autres sont des variantes.
    groups = {}
    for source, scholarship, valid in all_candidates:
        groups.setdefault(
            _opportunity_base_key(scholarship), []
        ).append((source, scholarship, valid))

    consolidated = []
    conflicted = []
    semantic_duplicates = 0
    for _key, items in groups.items():
        active_items = [
            item for item in items
            if item[2] and item[1].status == "open"
        ]
        if len(active_items) > 1:
            semantic_duplicates += len(active_items) - 1
        if len(items) == 1:
            _source, scholarship, valid = items[0]
            if valid and scholarship.status == "open":
                if scholarship.source_conflicts:
                    conflicted.append(scholarship)
                else:
                    consolidated.append(scholarship)
            continue
        canonical = next(
            (
                item[1] for item in active_items
                if (item[1].application_url or "").rstrip("/").endswith("/jj-wbgsp")
            ),
            None,
        ) or (
            min(
                active_items,
                key=lambda item: len(item[1].application_url or ""),
            )[1]
            if active_items else
            min(items, key=lambda item: len(item[1].application_url or ""))[1]
        )
        canonical.related_urls = list(dict.fromkeys([
            item.application_url for _source, item, _valid in items
            if item.application_url != canonical.application_url
        ]))
        if canonical.official_source_url:
            canonical.related_urls.append(canonical.official_source_url)
        if canonical.source_document_url:
            canonical.related_urls.append(canonical.source_document_url)
        canonical.related_sources = [
            {
                "source_id": item.source_id,
                "source_name": item.source_name,
                "official_source_url": item.official_source_url,
                "source_document_url": item.source_document_url,
            }
            for _source, item, _valid in items
        ]
        for _source, item, _valid in items:
            if item is canonical:
                continue
            for field in (
                "status", "deadline", "deadline_time", "deadline_timezone",
                "host_country", "funding_country", "target_country",
                "eligible_countries", "mali_eligible", "level",
            ):
                canonical_value = getattr(canonical, field)
                item_value = getattr(item, field)
                if canonical_value in (None, "", []):
                    continue
                if item_value in (None, "", []):
                    continue
                if _normalized_conflict_value(canonical_value) == \
                        _normalized_conflict_value(item_value):
                    continue
                message = (
                    "Valeurs contradictoires pour %s entre les sources "
                    "%s et %s."
                    % (field, canonical.source_id, item.source_id)
                )
                for _group_source, group_item, _group_valid in items:
                    if message not in group_item.source_conflicts:
                        group_item.source_conflicts.append(message)
            if item.official_source_url:
                canonical.related_urls.append(item.official_source_url)
            if item.source_document_url:
                canonical.related_urls.append(item.source_document_url)
            for field in (
                "host_country", "funding_country", "target_country",
                "eligible_countries", "mali_eligible", "application_windows",
                "domain", "eligibility", "benefits",
                "funding_coverage", "duration", "academic_year", "age_limit",
                "academic_requirements", "experience_required",
                "language_requirements", "required_documents",
                "application_route", "deadline", "deadline_time",
                "deadline_timezone", "deadline_context", "opened_at",
                "application_open_date",
            ):
                if getattr(canonical, field) in (None, "", []):
                    setattr(canonical, field, getattr(item, field))
            if item.source_conflicts:
                canonical.source_conflicts.extend(item.source_conflicts)
        canonical.related_urls = list(dict.fromkeys(canonical.related_urls))
        canonical.source_conflicts = list(dict.fromkeys(
            canonical.source_conflicts
        ))
        unique_sources = {}
        for item in canonical.related_sources:
            unique_sources[(item["source_id"], item["official_source_url"])] = item
        canonical.related_sources = list(unique_sources.values())
        for _group_source, group_item, _group_valid in items:
            group_item.related_urls = list(canonical.related_urls)
            group_item.related_sources = list(canonical.related_sources)
            group_item.source_conflicts = list(dict.fromkeys(
                group_item.source_conflicts + canonical.source_conflicts
            ))
        if active_items:
            if canonical.source_conflicts:
                conflicted.append(canonical)
            else:
                consolidated.append(canonical)

    for scholarship in conflicted:
        source = next(
            (
                item_source for item_source, item, valid in all_candidates
                if item is scholarship
            ),
            None,
        )
        if source is not None:
            total_non_open_offers.append((source, scholarship))
    total_non_open += len(conflicted)
    non_conflicted = [
        scholarship for scholarship in consolidated
        if not scholarship.source_conflicts
    ]
    unique = deduplicator.unique(non_conflicted)
    global_duplicates = (
        semantic_duplicates + len(non_conflicted) - len(unique)
    )

    saved = 0
    save_errors = []
    if not dry_run:
        for scholarship in unique:
            try:
                document_id = firestore.save(scholarship)
                saved += 1
                logger.info("Firestore OK | %s | %s", scholarship.title, document_id)
            except Exception as error:
                save_errors.append({
                    "title": scholarship.title,
                    "error": "%s: %s" % (type(error).__name__, error),
                })
                logger.exception("Erreur Firestore pour %s", scholarship.title)

    documents = []
    match_types = Counter()
    for scholarship in unique:
        plan = firestore.plan(scholarship)
        match_types[plan["match_type"]] += 1
        classification = accepted_lookup.get(scholarship.application_url, {})
        if not classification:
            for variant in scholarship.related_urls:
                if variant in accepted_lookup:
                    classification = accepted_lookup[variant]
                    break
        documents.append({
            "title": scholarship.title,
            "organization": scholarship.organization,
            "country": scholarship.country,
            "country_origin": scholarship.country_origin,
            "source_country": scholarship.source_country,
            "host_country": scholarship.host_country,
            "funding_country": scholarship.funding_country,
            "target_country": scholarship.target_country,
            "level": scholarship.level,
            "level_origin": scholarship.level_origin,
            "source_name": scholarship.source_name,
            "eligible_countries": scholarship.eligible_countries,
            "mali_eligible": scholarship.mali_eligible,
            "domain": scholarship.domain,
            "eligibility": scholarship.eligibility,
            "benefits": scholarship.benefits,
            "funding_coverage": scholarship.funding_coverage,
            "duration": scholarship.duration,
            "academic_year": scholarship.academic_year,
            "age_limit": scholarship.age_limit,
            "academic_requirements": scholarship.academic_requirements,
            "experience_required": scholarship.experience_required,
            "language_requirements": scholarship.language_requirements,
            "required_documents": scholarship.required_documents,
            "application_route": scholarship.application_route,
            "opened_at": scholarship.opened_at,
            "application_open_date": scholarship.application_open_date,
            "application_windows": scholarship.application_windows,
            "deadline": scholarship.deadline,
            "deadline_time": scholarship.deadline_time,
            "deadline_timezone": scholarship.deadline_timezone,
            "deadline_context": scholarship.deadline_context,
            "published_at": scholarship.published_at,
            "application_url": scholarship.application_url,
            "official_source_url": scholarship.official_source_url,
            "source_document_url": scholarship.source_document_url,
            "source_conflicts": scholarship.source_conflicts,
            "related_urls": scholarship.related_urls,
            "related_sources": scholarship.related_sources,
            "semantic_key": scholarship.semantic_key,
            "classification": {
                "score": classification.get("score"),
                "positives": classification.get("positives", []),
                "negatives": classification.get("negatives", []),
            },
            "source_id": scholarship.source_id,
            "document_id": plan["document_id"],
            "match_type": plan["match_type"],
            "fields": plan["fields"],
        })

    dump_index = {
        str(doc.get("_id")): doc for doc in dump_docs if doc.get("_id")
    }
    uncertain = 0
    for scholarship in unique:
        legacy = legacy_deduplicator_id(
            scholarship.source_id, scholarship.title
        )
        if legacy in dump_index and not any(
            d["document_id"] == legacy for d in documents
        ):
            uncertain += 1

    coverage = {}
    denominator = len(unique)
    if denominator:
        coverage = {
            "deadline": {
                "count": sum(1 for d in documents if d["deadline"]),
                "denominator": denominator,
            },
            "organization": {
                "count": sum(1 for d in documents if d["organization"]),
                "denominator": denominator,
            },
            "country": {
                "count": sum(1 for d in documents if d["country"]),
                "denominator": denominator,
            },
            "country_extracted": {
                "count": sum(
                    1 for d in documents if d["country_origin"] == "contenu"
                ),
                "denominator": denominator,
            },
            "level": {
                "count": sum(1 for d in documents if d["level"]),
                "denominator": denominator,
            },
            "level_extracted": {
                "count": sum(1 for d in documents if d["level_origin"]),
                "denominator": denominator,
            },
        }
    else:
        coverage = {
            key: {"count": 0, "denominator": 0, "note": "Non mesurable"}
            for key in (
                "deadline", "organization", "country", "country_extracted",
                "level", "level_extracted",
            )
        }

    reclassification_candidates = firestore.reclassify_expired_existing()
    reclassified_existing = 0
    reclassification_blocked = False
    if not dry_run and reclassification_candidates:
        if writes_allowed():
            firestore.reclassify_expired_existing(apply=True)
            reclassified_existing = len(reclassification_candidates)
        else:
            reclassification_blocked = True
            logger.warning(
                "Des opportunités historiques expirées nécessitent une "
                "reclassification, mais les écritures Firestore sont verrouillées."
            )

    dump_info = {
        "path": dump_path if dump_docs else None,
        "exists": bool(dump_docs),
        "snapshot_date": "2026-10-31 (instantané local, pas l'état réel de Firestore)",
        "documents": len(dump_docs),
        "historical_opportunities": sum(
            1 for d in dump_docs if d.get("is_opportunity") is True
        ),
        "historical_info_pages": sum(
            1 for d in dump_docs if d.get("is_opportunity") is False
        ),
        "historical_published": sum(
            1 for d in dump_docs if d.get("published") is True
        ),
        "offline_classification": _classify_dump(dump_docs) if dump_docs else {},
        "matched_existing": sum(
            1 for d in documents if d["match_type"] != "nouveau_document"
        ),
        "new_opportunities": sum(
            1 for d in documents if d["match_type"] == "nouveau_document"
        ),
        "uncertain_matches": uncertain,
        "historical_id_reuse": match_types.get("identifiant_historique", 0),
    }

    _update_internal_registry(registry_candidates, run_id)
    duration = time.perf_counter() - started
    report = {
        "run_id": run_id,
        "started_at_utc": started_at.isoformat(),
        "finished_at_utc": datetime.now(timezone.utc).isoformat(),
        "host": platform.node(),
        "mode": mode,
        "dry_run": dry_run,
        "duration_seconds": round(duration, 2),
        "configuration": {
            "REQUEST_TIMEOUT": settings.REQUEST_TIMEOUT,
            "REQUEST_RETRIES": settings.REQUEST_RETRIES,
            "MAX_CRAWL_DEPTH": settings.MAX_CRAWL_DEPTH,
            "MAX_CHILD_PAGES_PER_SOURCE": settings.MAX_CHILD_PAGES_PER_SOURCE,
            "GLOBAL_TIMEOUT_SECONDS": settings.GLOBAL_TIMEOUT_SECONDS,
            "SOURCE_WORKERS": settings.SOURCE_WORKERS,
            "POLITE_DELAY_MIN": settings.POLITE_DELAY_MIN,
            "POLITE_DELAY_MAX": settings.POLITE_DELAY_MAX,
            "RESPECT_ROBOTS_TXT": settings.RESPECT_ROBOTS_TXT,
            "ENABLE_BROWSER": settings.ENABLE_BROWSER,
        },
        "sources_configured": len(SOURCES),
        "sources_reported": len(source_reports),
        "sources_accessible": sum(
            1 for r in source_reports
            if any(
                item["status"] is not None and 200 <= item["status"] < 400
                for item in r.get("root_results", [])
            )
        ),
        "sources_in_error": sum(
            1 for r in source_reports
            if r["retrieval_status"] not in ("ok", None)
            or not any(
                item["status"] is not None and 200 <= item["status"] < 400
                for item in r.get("root_results", [])
            )
        ),
        "pages_examined": sum(r["pages_examined"] for r in source_reports),
        "internal_links_discovered": sum(
            r.get("internal_links_discovered", 0) for r in source_reports
        ),
        "external_links_discovered": sum(
            r.get("external_links_discovered", 0) for r in source_reports
        ),
        "trusted_external_links_discovered": sum(
            r.get("trusted_external_links_discovered", 0)
            for r in source_reports
        ),
        "pdf_detected": sum(
            r.get("pdf_detected", 0) for r in source_reports
        ),
        "pdf_read": sum(
            r.get("pdf_read", 0) for r in source_reports
        ),
        "ocr_needed": sum(
            r.get("ocr_needed", 0) for r in source_reports
        ),
        "browser_pages_rendered": sum(
            r.get("browser_rendered", 0) for r in source_reports
        ),
        "browser_fallbacks": sum(
            r.get("browser_fallbacks", 0) for r in source_reports
        ),
        "documents_detected": sum(
            r.get("documents_detected", 0) for r in source_reports
        ),
        "documents_read": sum(
            r.get("documents_read", 0) for r in source_reports
        ),
        "document_failed": sum(
            r.get("document_failed", 0) for r in source_reports
        ),
        "documents_unsupported": sum(
            r.get("documents_unsupported", 0) for r in source_reports
        ),
        "redirects_blocked": sum(
            r.get("redirects_blocked", 0) for r in source_reports
        ),
        "offers_detected": total_found,
        "offers_valid": len(total_valid),
        "registry_candidates": len(registry_candidates),
        "offers_upcoming": [
            {
                "title": scholarship.title,
                "organization": scholarship.organization,
                "country": scholarship.country,
                "source_country": scholarship.source_country,
                "host_country": scholarship.host_country,
                "funding_country": scholarship.funding_country,
                "target_country": scholarship.target_country,
                "eligible_countries": scholarship.eligible_countries,
                "mali_eligible": scholarship.mali_eligible,
                "level": scholarship.level,
                "opened_at": scholarship.opened_at,
                "application_open_date": scholarship.application_open_date,
                "application_windows": scholarship.application_windows,
                "deadline": scholarship.deadline,
                "deadline_time": scholarship.deadline_time,
                "deadline_timezone": scholarship.deadline_timezone,
                "application_url": scholarship.application_url,
                "official_source_url": scholarship.official_source_url,
                "source_document_url": scholarship.source_document_url,
                "academic_year": scholarship.academic_year,
                "source_id": scholarship.source_id,
                "status": scholarship.status,
            }
            for _source, scholarship in total_upcoming
        ],
        "offers_non_open_excluded": total_non_open,
        "offers_non_open": [
            {
                "title": scholarship.title,
                "organization": scholarship.organization,
                "source_country": scholarship.source_country,
                "host_country": scholarship.host_country,
                "target_country": scholarship.target_country,
                "eligible_countries": scholarship.eligible_countries,
                "mali_eligible": scholarship.mali_eligible,
                "status": scholarship.status,
                "opened_at": scholarship.opened_at,
                "application_windows": scholarship.application_windows,
                "deadline": scholarship.deadline,
                "application_url": scholarship.application_url,
                "official_source_url": scholarship.official_source_url,
                "source_id": scholarship.source_id,
            }
            for _source, scholarship in total_non_open_offers
        ],
        "offers_rejected": total_rejected,
        "duplicates_removed": global_duplicates,
        "semantic_duplicates": semantic_duplicates,
        "offers_conflict_excluded": len(conflicted),
        "offers_unique": len(unique),
        "pages_hub": sum(r["pages_hub"] for r in source_reports),
        "pages_rejected": sum(r["pages_rejected"] for r in source_reports),
        "documents_prepared": len(documents),
        "firestore_writes": saved,
        "expired_existing_candidates": len(reclassification_candidates),
        "expired_existing_reclassified": reclassified_existing,
        "expired_existing_write_blocked": reclassification_blocked,
        "save_errors": save_errors,
        "source_errors": source_errors,
        "coverage": coverage,
        "dump_compatibility": dump_info,
        "per_source": source_reports,
        "offers": documents,
    }

    _write_run_reports(report, run_id)
    _remove_progress_snapshot(run_id)
    CURRENT_RUN_ID = None
    logger.info("Rapports écrits dans : %s", RUNS_DIR)
    if dry_run:
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        legacy_output = os.path.join(
            OUTPUT_DIR,
            "scholarship_dry_run_%s_%s.json" % (_timestamp(), os.getpid()),
        )
        _atomic_json_write(legacy_output, report)
        logger.info("Rapport dry-run : %s", legacy_output)

    logger.info("==========================================")
    logger.info("COLLECTE TERMINEE")
    logger.info("Sources : %s", len(SOURCES))
    logger.info("Detectees : %s", total_found)
    logger.info("Validees : %s", len(total_valid))
    logger.info("Uniques : %s", len(unique))
    logger.info("Documents prepares : %s", len(documents))
    logger.info("Rejetees : %s", total_rejected)
    logger.info("Duree : %.2fs", duration)
    logger.info("==========================================")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Collecteur de bourses Lumesys")
    parser.add_argument(
        "--mode", choices=("local", "online", "hybrid")
    )
    parser.add_argument(
        "--write", action="store_true",
        help="Autorise la préparation des écritures (le verrou Firestore reste requis).",
    )
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument(
        "--no-dry-run", action="store_true", dest="legacy_write",
        help=argparse.SUPPRESS,
    )
    parser.add_argument("--loop", action="store_true")
    parser.add_argument("--interval", type=int, default=3600)
    args = parser.parse_args()
    mode = args.mode or ("online" if args.legacy_write else "local")
    if args.interval < 1:
        parser.error("--interval doit être un entier positif.")
    if args.write and args.legacy_write:
        parser.error("Utilisez un seul de --write ou --no-dry-run.")
    if args.dry_run and (args.write or args.legacy_write):
        parser.error("--dry-run ne peut pas être combiné avec une option d'écriture.")
    dry_run = not (args.write or args.legacy_write)
    if mode == "local" and not dry_run:
        parser.error("Les écritures sont interdites en mode local.")
    try:
        if args.loop:
            while True:
                run(dry_run=dry_run, mode=mode)
                logger.info(
                    "Prochaine collecte dans %s secondes.", args.interval
                )
                time.sleep(args.interval)
        else:
            run(dry_run=dry_run, mode=mode)
    except KeyboardInterrupt:
        logger.info("Arret demande.")
        try:
            _write_terminal_report("interrupted", mode=mode)
        except Exception:
            logger.exception("Impossible d'écrire le rapport d'interruption.")
        sys.exit(0)
    except Exception as error:
        logger.exception("Erreur fatale.")
        try:
            _write_terminal_report("failed", error=error, mode=mode)
        except Exception:
            logger.exception("Impossible d'écrire le rapport d'échec.")
        sys.exit(1)
