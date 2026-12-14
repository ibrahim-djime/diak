import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from app.services.normalizer import (
    Normalizer,
    deadline_has_passed,
    detect_deadline,
    detect_deadline_time,
    detect_application_windows,
    detect_opened_at,
)
from app.collectors.generic import should_accept


class NormalizerDeadlineTests(unittest.TestCase):
    def test_extracts_french_deadline_and_time(self):
        text = "Date limite : 11 décembre 2026 à 16 h 00."

        self.assertEqual(detect_deadline(text), "2026-12-11")
        self.assertEqual(detect_deadline_time(text), ("16:00", None))

    def test_future_official_call_deadline_implies_open_when_no_future_start(self):
        normalized = Normalizer().normalize(
            title="Bourse de master pour la Chine",
            organization="DGESRS",
            source_id="dgesrs-mali",
            source_url="https://example.org/call",
            application_url="https://example.org/call",
            description="",
            country="Mali",
            text=(
                "Appel à candidature pour une bourse de master. "
                "Date limite : 11 décembre 2027. Nationalité malienne."
            ),
            main_text=(
                "Appel à candidature pour une bourse de master. "
                "Date limite : 11 décembre 2027. Nationalité malienne."
            ),
        )

        self.assertEqual(normalized["status"], "open")
        self.assertIs(normalized["mali_eligible"], True)

    def test_extracts_timezone_without_treating_day_as_hour(self):
        text = "Application deadline: December 31, 2026 at 23:59 CET."

        self.assertEqual(detect_deadline(text), "2026-12-31")
        self.assertEqual(detect_deadline_time(text), ("23:59", "CET"))

    def test_extracts_beijing_timezone_and_time_from_french_deadline(self):
        text = (
            "Au plus tard le 11 décembre 2026 à 16 heures "
            "(heure de Pékin)."
        )

        self.assertEqual(detect_deadline(text), "2026-12-11")
        self.assertEqual(
            detect_deadline_time(text),
            ("16:00", "BEIJING TIME"),
        )

    def test_deadline_time_is_bound_to_the_selected_candidate_deadline(self):
        text = (
            "Deadline for institutions: January 8, 2027 at 17:00 CET. "
            "Applications close on January 6, 2027 at 23:59 CET."
        )

        deadline = detect_deadline(text)

        self.assertEqual(deadline, "2027-01-06")
        self.assertEqual(
            detect_deadline_time(text, deadline_date=deadline),
            ("23:59", "CET"),
        )

    def test_same_day_cutoff_is_compared_in_the_published_timezone(self):
        zone = ZoneInfo("Europe/Paris")
        deadline = "2026-12-10"

        self.assertFalse(deadline_has_passed(
            deadline, "16:00", "CET",
            now=datetime(2026, 12, 10, 15, 59, tzinfo=zone),
        ))
        self.assertTrue(deadline_has_passed(
            deadline, "16:00", "CET",
            now=datetime(2026, 12, 10, 16, 1, tzinfo=zone),
        ))

    def test_source_country_is_not_reported_as_study_destination(self):
        scholarship = Normalizer().normalize(
            title="Bourse de coopération",
            organization="Organisme de test",
            source_id="source-test",
            source_url="https://example.org/announcement",
            application_url="https://example.org/apply",
            description="",
            country="Mali",
            text=(
                "Destination : Chine. Nationalité malienne. "
                "Année universitaire 2027-2028."
            ),
            main_text=(
                "Destination : Chine. Nationalité malienne. "
                "Année universitaire 2027-2028."
            ),
        )

        self.assertEqual(scholarship["source_country"], "Mali")
        self.assertEqual(scholarship["host_country"], "Chine")
        self.assertEqual(scholarship["target_country"], "Mali")
        self.assertEqual(scholarship["academic_year"], "2027-2028")

    def test_selects_current_plant_health_call_not_self_funded_round(self):
        text = (
            "First call: 2026-10-01 to 2026-12-31. "
            "Second round: 2027-05-20 to 2027-06-15. "
            "The second round is self-funded or external funding only; "
            "no Erasmus Mundus scholarships are offered."
        )
        windows = detect_application_windows(text)
        self.assertEqual(len(windows), 2)

        normalized = Normalizer().normalize(
            title="PlantHealth Scholarship",
            organization="PlantHealth",
            source_id="plant-health",
            source_url="https://example.org/call",
            application_url="https://example.org/apply",
            description="",
            country="Spain",
            text=text,
            main_text=text,
        )

        self.assertEqual(normalized["status"], "open")
        self.assertEqual(normalized["deadline"], "2026-12-31")
        self.assertEqual(normalized["application_windows"], windows)

    def test_application_windows_accept_french_numeric_dates(self):
        windows = detect_application_windows(
            "Premier appel : du 01/10/2026 au 31/12/2026."
        )

        self.assertEqual(len(windows), 1)
        self.assertEqual(windows[0]["start_date"], "2026-10-01")
        self.assertEqual(windows[0]["end_date"], "2026-12-31")

    def test_extracts_two_numbered_world_bank_windows(self):
        windows = detect_application_windows(
            "Application Window #1 from January 18 to February 26, 2027. "
            "Application Window #2 from March 29 to May 21, 2027."
        )

        self.assertEqual(len(windows), 2)
        self.assertEqual(windows[0]["end_date"], "2027-02-26")
        self.assertEqual(windows[1]["end_date"], "2027-05-21")

    def test_extracts_mandela_dates_and_african_nationality_scope(self):
        self.assertEqual(
            detect_opened_at(
                "Applications for the 2028 cohort will open on 9 March 2027."
            ),
            "2027-03-09",
        )
        self.assertEqual(
            detect_deadline(
                "La date limite est fixée au mercredi 14 avril 2027."
            ),
            "2027-04-14",
        )
        normalized = Normalizer().normalize(
            title="Mandela Rhodes Scholarship 2028",
            organization="Mandela Rhodes Foundation",
            source_id="mandela-rhodes",
            source_url="https://example.org/apply",
            application_url="https://example.org/apply",
            description="",
            country="South Africa",
            text="Applicants must be citizens of an African country.",
            main_text="Applicants must be citizens of an African country.",
        )

        self.assertIs(normalized["mali_eligible"], True)

    def test_extracts_opening_and_deadline_dates_for_future_calls(self):
        self.assertEqual(
            detect_opened_at(
                "Les candidatures pour la classe de 2028 débuteront "
                "en 9 mars 2027."
            ),
            "2027-03-09",
        )
        self.assertEqual(
            detect_deadline(
                "Applications close on January 6, 2027 for institutional submission."
            ),
            "2027-01-06",
        )

    def test_generic_program_title_needs_application_and_programme_evidence(self):
        self.assertTrue(should_accept(
            3,
            False,
            "IsDB",
            "",
            "Scholarship applications are open for master's studies. "
            "The fully funded programme deadline is February 28, 2027. Apply now.",
        ))
        self.assertFalse(should_accept(
            3,
            False,
            "Scholarships",
            "",
            "Scholarship information and deadline: February 28, 2027.",
        ))

    def test_mali_eligibility_stays_unknown_without_explicit_country_scope(self):
        normalized = Normalizer().normalize(
            title="International Scholarship",
            organization="University",
            source_id="international",
            source_url="https://example.org/scholarship",
            application_url="https://example.org/apply",
            description="",
            country="Switzerland",
            text="Open to international applicants. Apply online.",
            main_text="Open to international applicants. Apply online.",
        )

        self.assertIsNone(normalized["mali_eligible"])

    def test_mali_eligibility_is_false_for_japanese_nationals_only(self):
        normalized = Normalizer().normalize(
            title="JJ/WBGSP",
            organization="World Bank",
            source_id="world-bank",
            source_url="https://example.org/japan",
            application_url="https://example.org/apply",
            description="",
            country="International",
            text="The scholarship is open to Japanese nationals only.",
            main_text="The scholarship is open to Japanese nationals only.",
        )

        self.assertIs(normalized["mali_eligible"], False)


if __name__ == "__main__":
    unittest.main()
