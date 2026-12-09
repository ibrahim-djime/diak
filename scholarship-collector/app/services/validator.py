from datetime import date

import dateparser


EXCLUDED_TITLES = [
    "faq", "eligibility", "criteria", "fields of study",
    "host universities", "application guidance", "how to apply",
    "find a course", "find a programme", "about", "why study",
    "funding", "timeline", "application timeline", "before you apply",
    "online application", "application deadlines", "breadcrumb",
    "frequently asked questions", "host a chevening", "who can apply",
]


class Validator:

    def validate(self, scholarship):

        errors = []

        title = (scholarship.title or "").strip()
        title_lower = title.lower()

        if not title:
            errors.append("Titre manquant")

        if any(keyword in title_lower for keyword in EXCLUDED_TITLES):
            errors.append("Page informative exclue")

        if not scholarship.organization:
            errors.append("Organisme manquant")

        if not scholarship.source_url:
            errors.append("Source officielle manquante")

        if not scholarship.application_url:
            errors.append("Lien de candidature manquant")

        if scholarship.status not in (
            "open",
            "closed",
            "upcoming",
            "to_verify",
        ):
            errors.append("Statut invalide")

        if scholarship.deadline:

            try:

                deadline = dateparser.parse(
                    scholarship.deadline
                ).date()

                if deadline < date.today():

                    scholarship.status = "closed"

            except Exception:

                errors.append(
                    "Date limite invalide"
                )

        if (
            scholarship.status == "open"
            and scholarship.confidence < 0.45
        ):

            scholarship.status = "to_verify"

        if not scholarship.level:

            errors.append(
                "Niveau d'études non identifié"
            )

        return len(errors) == 0, errors
