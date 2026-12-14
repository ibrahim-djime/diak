import unittest

from app.models.scholarship import Scholarship
from app.services.validator import Validator


class ValidatorExpiredDeadlineTests(unittest.TestCase):
    def make_scholarship(self, deadline):
        return Scholarship(
            title="Bourse de test",
            organization="Organisme de test",
            source_id="source-test",
            source_url="https://example.org/announcement",
            application_url="https://example.org/apply",
            level=["master"],
            deadline=deadline,
            status="open",
            confidence=0.9,
        )

    def test_expired_deadline_is_rejected(self):
        scholarship = self.make_scholarship("2000-01-01")

        valid, errors = Validator().validate(scholarship)

        self.assertFalse(valid)
        self.assertEqual(scholarship.status, "expired")
        self.assertIn("Date limite dépassée", errors)

    def test_future_deadline_remains_valid(self):
        scholarship = self.make_scholarship("2999-12-31")

        valid, errors = Validator().validate(scholarship)

        self.assertTrue(valid)
        self.assertEqual(errors, [])
        self.assertEqual(scholarship.status, "open")


if __name__ == "__main__":
    unittest.main()
