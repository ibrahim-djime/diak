import json
import os
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import urlparse

from bs4 import BeautifulSoup

from app.collectors.generic import GenericCollector, should_accept
from app.config.settings import settings
from app.config.sources import SOURCES
from app.firebase.firestore import FirestoreService
from app.services.deduplicator import Deduplicator
from app.services.fetcher import Fetcher
from app.services.identity import legacy_deduplicator_id, normalize_title
from app.services.validator import Validator
from app.utils.logging import setup_logging

logger = setup_logging()

OUTPUT_DIR = os.path.join(os.getcwd(), "dry-run")


def _timestamp():
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _source_report(source, collector, detected, valid, duplicates, invalid):
    reasons = collector.report["rejection_reasons"]
    top_reasons = dict(Counter(reasons).most_common(8))
    robots = collector.report.get("robots", {})
    return {
        "name": source["name"],
        "url": source["url"],
        "retrieval_status": collector.report.get("source_status", "ok"),
        "root_status": collector.report.get("root_status"),
        "pages_examined": collector.report["pages_examined"],
        "pages_hub": collector.report["pages_hub"],
        "accepted_details": collector.report["accepted_details"][:10],
        "offers_detected": detected,
        "offers_valid": valid,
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


def run(dry_run=True):
    started = time.perf_counter()
    deadline = started + settings.GLOBAL_TIMEOUT_SECONDS

    logger.info("==========================================")
    logger.info("LUMESYS SCHOLARSHIP COLLECTOR")
    logger.info("Mode : %s", "DRY-RUN (aucune écriture)" if dry_run else "REEL")
    logger.info("Sources configurees : %s", len(SOURCES))
    logger.info("==========================================")

    fetcher = Fetcher()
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
    total_rejected = 0
    source_errors = []
    source_reports = []

    for index, source in enumerate(SOURCES, start=1):
        if time.monotonic() >= deadline:
            logger.warning("Timeout global atteint avant la source %s", source["name"])
            source_errors.append({"name": source["name"], "error": "timeout global"})
            break
        logger.info("[%s/%s] Verification : %s", index, len(SOURCES), source["name"])
        if source.get("disabled"):
            reason = source.get("disabled_reason", "source désactivée")
            logger.warning("%s : source désactivée (%s)", source["name"], reason)
            source_errors.append({"name": source["name"], "error": reason})
            source_reports.append({
                "name": source["name"],
                "url": source["url"],
                "retrieval_status": "source_desactivee",
                "root_status": None,
                "pages_examined": 0,
                "pages_hub": 0,
                "accepted_details": [],
                "offers_detected": 0,
                "offers_valid": 0,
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
        collector = GenericCollector(
            source,
            fetcher,
            deadline_check=lambda: time.monotonic() >= deadline,
        )
        source_detected = 0
        source_valid = 0
        source_invalid = 0
        try:
            scholarships = collector.collect()
            source_detected = len(scholarships)
            total_found += source_detected
            for scholarship in scholarships:
                valid, errors = validator.validate(scholarship)
                if valid:
                    source_valid += 1
                    total_valid.append((source, scholarship))
                else:
                    source_invalid += 1
                    total_rejected += 1
                    logger.warning(
                        "Offre rejetee : %s | %s", scholarship.title, errors
                    )
        except Exception as error:
            source_errors.append({
                "name": source["name"],
                "error": "%s: %s" % (type(error).__name__, error),
            })
            logger.exception("Erreur sur %s", source["name"])

        identifiers = [
            deduplicator.make_id(scholarship)
            for src, scholarship in total_valid if src["id"] == source["id"]
        ]
        duplicates = len(identifiers) - len(set(identifiers))
        source_reports.append(
            _source_report(
                source, collector, source_detected,
                source_valid, duplicates, source_invalid,
            )
        )
        logger.info(
            "%s : detectees=%s validees=%s pages=%s",
            source["name"], source_detected, source_valid,
            collector.report["pages_examined"],
        )

    accepted_lookup = {}
    for report_item in source_reports:
        for detail in report_item.get("accepted_details", []):
            accepted_lookup[detail["url"]] = detail

    # Consolidation sémantique : plusieurs URL d'un même programme ne
    # produisent qu'une opportunité canonique ; les autres sont des variantes.
    groups = {}
    for _source, scholarship in total_valid:
        groups.setdefault(scholarship.semantic_key, []).append(scholarship)

    consolidated = []
    semantic_duplicates = 0
    for _key, items in groups.items():
        if len(items) == 1:
            consolidated.append(items[0])
            continue
        semantic_duplicates += len(items) - 1
        canonical = next(
            (s for s in items if s.application_url.rstrip("/").endswith("/jj-wbgsp")),
            None,
        ) or sorted(items, key=lambda s: len(s.application_url))[0]
        canonical.related_urls = list(dict.fromkeys([
            s.application_url for s in items
            if s.application_url != canonical.application_url
        ]))
        for item in items:
            if item is canonical:
                continue
            if item.eligible_countries and not canonical.eligible_countries:
                canonical.eligible_countries = item.eligible_countries
            if item.deadline and not canonical.deadline:
                canonical.deadline = item.deadline
                canonical.deadline_context = item.deadline_context
        consolidated.append(canonical)

    unique = deduplicator.unique(consolidated)
    global_duplicates = len(total_valid) - len(unique)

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
            "level": scholarship.level,
            "level_origin": scholarship.level_origin,
            "eligible_countries": scholarship.eligible_countries,
            "opened_at": scholarship.opened_at,
            "deadline": scholarship.deadline,
            "deadline_context": scholarship.deadline_context,
            "published_at": scholarship.published_at,
            "application_url": scholarship.application_url,
            "related_urls": scholarship.related_urls,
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

    duration = time.perf_counter() - started
    report = {
        "started_at_utc": datetime.now(timezone.utc).isoformat(),
        "mode": "dry-run" if dry_run else "reel",
        "duration_seconds": round(duration, 2),
        "configuration": {
            "REQUEST_TIMEOUT": settings.REQUEST_TIMEOUT,
            "REQUEST_RETRIES": settings.REQUEST_RETRIES,
            "MAX_CRAWL_DEPTH": settings.MAX_CRAWL_DEPTH,
            "MAX_CHILD_PAGES_PER_SOURCE": settings.MAX_CHILD_PAGES_PER_SOURCE,
            "GLOBAL_TIMEOUT_SECONDS": settings.GLOBAL_TIMEOUT_SECONDS,
            "POLITE_DELAY_MIN": settings.POLITE_DELAY_MIN,
            "POLITE_DELAY_MAX": settings.POLITE_DELAY_MAX,
            "RESPECT_ROBOTS_TXT": settings.RESPECT_ROBOTS_TXT,
            "ENABLE_BROWSER": settings.ENABLE_BROWSER,
        },
        "sources_configured": len(SOURCES),
        "sources_reported": len(source_reports),
        "sources_accessible": sum(
            1 for r in source_reports
            if r["root_status"] is not None and 200 <= r["root_status"] < 400
        ),
        "sources_in_error": sum(
            1 for r in source_reports
            if r["retrieval_status"] not in ("ok", None)
            or r["root_status"] is None
            or (r["root_status"] and r["root_status"] >= 400)
        ),
        "pages_examined": sum(r["pages_examined"] for r in source_reports),
        "offers_detected": total_found,
        "offers_valid": len(total_valid),
        "offers_rejected": total_rejected,
        "duplicates_removed": global_duplicates,
        "semantic_duplicates": semantic_duplicates,
        "offers_unique": len(unique),
        "pages_hub": sum(r["pages_hub"] for r in source_reports),
        "pages_rejected": sum(r["pages_rejected"] for r in source_reports),
        "documents_prepared": len(documents),
        "firestore_writes": saved,
        "save_errors": save_errors,
        "source_errors": source_errors,
        "coverage": coverage,
        "dump_compatibility": dump_info,
        "per_source": source_reports,
        "offers": documents,
    }

    if dry_run:
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        output = os.path.join(
            OUTPUT_DIR, "scholarship_dry_run_%s_%s.json" % (
                _timestamp(), os.getpid()
            )
        )
        with open(output, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False, indent=2)
        logger.info("Rapport ecrit : %s", output)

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
    dry_run = "--no-dry-run" not in sys.argv
    loop = "--loop" in sys.argv
    interval = 3600
    for arg in sys.argv:
        if arg.startswith("--interval="):
            try:
                interval = int(arg.split("=", 1)[1])
            except ValueError:
                pass
    try:
        if loop:
            while True:
                run(dry_run=dry_run)
                logger.info("Prochaine collecte dans %s secondes.", interval)
                time.sleep(interval)
        else:
            run(dry_run=dry_run)
    except KeyboardInterrupt:
        logger.info("Arret demande.")
        sys.exit(0)
    except Exception:
        logger.exception("Erreur fatale.")
        sys.exit(1)
