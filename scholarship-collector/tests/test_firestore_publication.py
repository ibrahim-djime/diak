import unittest
from unittest.mock import patch

from app.firebase.firestore import FirestoreService, FirestoreWriteBlocked
from app.models.scholarship import Scholarship


class FirestorePublicationTests(unittest.TestCase):
    def make_scholarship(self):
        return Scholarship(
            title="Bourse de test",
            organization="Université de test",
            source_id="source-test",
            source_url="https://example.org",
            application_url="https://example.org/apply",
        )

    def test_new_validated_scholarship_is_published(self):
        service = FirestoreService.offline_empty()

        plan = service.plan(self.make_scholarship())

        self.assertIs(plan["fields"]["published"], True)

    def test_existing_unpublished_scholarship_is_published(self):
        service = FirestoreService.offline_empty()
        scholarship = self.make_scholarship()
        document_id = service._candidate_ids(scholarship)[0]
        service._offline_docs[document_id] = {
            "published": False,
            "editor_note": "Conserver cette note",
        }

        plan = service.plan(scholarship)

        self.assertIs(plan["fields"]["published"], True)
        self.assertEqual(plan["fields"]["editor_note"], "Conserver cette note")

    def test_mali_eligibility_and_application_windows_reach_firestore_plan(self):
        scholarship = self.make_scholarship()
        scholarship.mali_eligible = False
        scholarship.application_windows = [{
            "name": "Window 1",
            "start_date": "2027-01-01",
            "end_date": "2027-02-01",
        }]

        plan = FirestoreService.offline_empty().plan(scholarship)

        self.assertIs(plan["fields"]["mali_eligible"], False)
        self.assertEqual(
            plan["fields"]["application_windows"],
            scholarship.application_windows,
        )

    def test_expired_existing_opportunity_is_found_without_writing(self):
        service = FirestoreService.offline_empty()
        service._offline_docs["old-opportunity"] = {
            "title": "Ancienne bourse",
            "deadline": "2000-01-01",
            "status": "open",
            "published": True,
        }

        candidates = service.reclassify_expired_existing()

        self.assertEqual(
            [candidate["document_id"] for candidate in candidates],
            ["old-opportunity"],
        )
        self.assertEqual(service._offline_docs["old-opportunity"]["status"], "open")

    def test_expired_reclassification_keeps_firestore_write_lock(self):
        service = FirestoreService.offline_empty()
        service._offline_docs["old-opportunity"] = {
            "deadline": "2000-01-01",
            "status": "open",
        }

        with patch.dict("os.environ", {}, clear=False):
            with patch("app.firebase.firestore.writes_allowed", return_value=False):
                with self.assertRaises(FirestoreWriteBlocked):
                    service.reclassify_expired_existing(apply=True)


if __name__ == "__main__":
    unittest.main()
