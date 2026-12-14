import json
import os
import tempfile
import unittest
from unittest.mock import patch

from app.main import (
    _is_publishable,
    _opportunity_base_key,
    _redact_sensitive,
    _update_internal_registry,
    _write_run_reports,
    run,
)
from app.collectors.generic import GenericCollector
from app.config.settings import settings
from app.firebase.firestore import FirestoreService
from app.models.scholarship import Scholarship


class MainReportingTests(unittest.TestCase):
    def make_scholarship(self, **overrides):
        values = {
            "title": "Global Scholarship",
            "organization": "Official Fund",
            "source_id": "test-source",
            "source_url": "https://example.org/call",
            "status": "open",
        }
        values.update(overrides)
        return Scholarship(**values)

    def test_mali_eligibility_does_not_change_open_publication_status(self):
        scholarship = self.make_scholarship(mali_eligible=False)

        self.assertTrue(_is_publishable(scholarship, valid=True))

        scholarship.source_conflicts.append("Contradictory deadline")
        self.assertFalse(_is_publishable(scholarship, valid=True))

    def test_semantic_key_keeps_different_destinations_separate(self):
        first = self.make_scholarship(target_country="France")
        second = self.make_scholarship(target_country="Japan")

        self.assertNotEqual(
            _opportunity_base_key(first),
            _opportunity_base_key(second),
        )

    def test_report_redaction_masks_sensitive_query_parameters(self):
        result = _redact_sensitive({
            "application_url": (
                "https://example.org/apply?token=secret&campaign=summer"
            ),
            "Authorization": "Bearer abc.def.ghi",
        })

        self.assertIn("token=[REDACTED]", result["application_url"])
        self.assertIn("campaign=summer", result["application_url"])
        self.assertEqual(result["Authorization"], "[REDACTED]")

    def test_reports_and_registry_are_written_to_configured_paths(self):
        scholarship = self.make_scholarship(mali_eligible=False)
        with tempfile.TemporaryDirectory() as directory:
            reports_dir = os.path.join(directory, "reports")
            runs_dir = os.path.join(reports_dir, "runs")
            registry_path = os.path.join(reports_dir, "registry.json")
            report = {
                "mode": "local",
                "sources_configured": 1,
                "pages_examined": 2,
                "offers_detected": 1,
                "offers_valid": 1,
                "sources_in_error": 0,
            }
            with patch("app.main.REPORTS_DIR", reports_dir), \
                    patch("app.main.RUNS_DIR", runs_dir), \
                    patch("app.main.REGISTRY_PATH", registry_path):
                _write_run_reports(report, "test-run")
                registry = _update_internal_registry(
                    [scholarship], "test-run",
                    now="2026-12-11T12:00:00+00:00",
                )

            with open(os.path.join(runs_dir, "test-run.json"), encoding="utf-8") as handle:
                written_report = json.load(handle)
            self.assertEqual(written_report["mode"], "local")
            self.assertTrue(os.path.isfile(os.path.join(runs_dir, "test-run.md")))
            record = next(iter(registry.values()))
            self.assertEqual(record["status_history"][-1]["status"], "open")
            self.assertIs(record["mali_eligible"], False)
            self.assertTrue(os.path.isfile(registry_path))

    def test_local_run_reports_open_offer_even_when_not_mali_eligible(self):
        source = {
            "id": "test-source",
            "name": "Test source",
            "url": "https://example.org",
        }
        collector = GenericCollector(source, None)
        collector.report["root_status"] = 200
        collector.report["root_results"] = [{
            "url": source["url"],
            "status": 200,
            "final_url": source["url"],
            "status_class": "ok",
        }]
        scholarship = self.make_scholarship(
            application_url="https://example.org/apply",
            level=["Master"],
            status="open",
            mali_eligible=False,
            confidence=0.9,
            deadline="2030-12-31",
            semantic_key="global scholarship|2030",
        )

        with tempfile.TemporaryDirectory() as directory:
            reports_dir = os.path.join(directory, "reports")
            runs_dir = os.path.join(reports_dir, "runs")
            registry_path = os.path.join(reports_dir, "registry.json")
            offline_firestore = FirestoreService.offline_empty()
            with patch("app.main.SOURCES", [source]), \
                    patch(
                        "app.main._collect_source",
                        return_value=(collector, [scholarship], None),
                    ), \
                    patch("app.main.FirestoreService.offline_empty",
                          return_value=offline_firestore), \
                    patch.object(settings, "SOURCE_WORKERS", 1), \
                    patch.object(settings, "GLOBAL_TIMEOUT_SECONDS", 30), \
                    patch.object(
                        settings, "HISTORICAL_DUMP",
                        os.path.join(directory, "missing-dump.json"),
                    ), \
                    patch("app.main.REPORTS_DIR", reports_dir), \
                    patch("app.main.RUNS_DIR", runs_dir), \
                    patch("app.main.REGISTRY_PATH", registry_path), \
                    patch("app.main.OUTPUT_DIR", os.path.join(directory, "dry-run")):
                report = run()

            self.assertEqual(report["offers_valid"], 1)
            self.assertEqual(report["firestore_writes"], 0)
            self.assertEqual(report["mode"], "local")
            self.assertEqual(report["registry_candidates"], 1)
            self.assertTrue(os.path.isfile(os.path.join(reports_dir, "latest.json")))

    def test_deadline_conflict_between_sources_blocks_publication(self):
        sources = [
            {
                "id": "source-one",
                "name": "Source one",
                "url": "https://one.example.org",
            },
            {
                "id": "source-two",
                "name": "Source two",
                "url": "https://two.example.org",
            },
            {
                "id": "source-three",
                "name": "Source three",
                "url": "https://three.example.org",
            },
        ]
        scholarships = {
            "source-one": self.make_scholarship(
                source_id="source-one",
                application_url="https://example.org/apply",
                official_source_url="https://one.example.org/call",
                level=["Master"],
                status="open",
                confidence=0.9,
                deadline="2030-12-31",
            ),
            "source-two": self.make_scholarship(
                source_id="source-two",
                application_url="https://example.org/apply",
                official_source_url="https://two.example.org/call",
                level=["Master"],
                status="open",
                confidence=0.9,
                deadline="2030-11-30",
            ),
            "source-three": self.make_scholarship(
                source_id="source-three",
                application_url="https://example.org/apply",
                official_source_url="https://three.example.org/call",
                level=["Master"],
                status="closed",
                confidence=0.9,
                deadline="2030-12-31",
            ),
        }

        def collect_source(source, _deadline):
            return GenericCollector(source, None), [
                scholarships[source["id"]]
            ], None

        with tempfile.TemporaryDirectory() as directory:
            reports_dir = os.path.join(directory, "reports")
            offline_firestore = FirestoreService.offline_empty()
            with patch("app.main.SOURCES", sources), \
                    patch("app.main._collect_source", side_effect=collect_source), \
                    patch("app.main.FirestoreService.offline_empty",
                          return_value=offline_firestore), \
                    patch.object(settings, "SOURCE_WORKERS", 1), \
                    patch.object(settings, "GLOBAL_TIMEOUT_SECONDS", 30), \
                    patch.object(
                        settings, "HISTORICAL_DUMP",
                        os.path.join(directory, "missing-dump.json"),
                    ), \
                    patch("app.main.REPORTS_DIR", reports_dir), \
                    patch("app.main.RUNS_DIR", os.path.join(reports_dir, "runs")), \
                    patch("app.main.REGISTRY_PATH",
                          os.path.join(reports_dir, "registry.json")), \
                    patch("app.main.OUTPUT_DIR", os.path.join(directory, "dry-run")):
                report = run()

            self.assertEqual(report["offers_valid"], 2)
            self.assertEqual(report["offers_conflict_excluded"], 1)
            self.assertEqual(report["offers_unique"], 0)
            self.assertEqual(report["firestore_writes"], 0)
            self.assertTrue(scholarships["source-one"].source_conflicts)
            self.assertTrue(scholarships["source-two"].source_conflicts)
            self.assertTrue(scholarships["source-three"].source_conflicts)
            self.assertTrue(any(
                "status" in conflict
                for conflict in scholarships["source-three"].source_conflicts
            ))
            with open(
                os.path.join(reports_dir, "registry.json"), encoding="utf-8"
            ) as handle:
                registry = json.load(handle)
            self.assertEqual(
                len(next(iter(registry.values()))["related_sources"]), 3
            )


if __name__ == "__main__":
    unittest.main()
