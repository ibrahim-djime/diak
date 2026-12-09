import unittest

from app.firebase.firestore import FirestoreService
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


if __name__ == "__main__":
    unittest.main()
