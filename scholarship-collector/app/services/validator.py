from app.services.normalizer import deadline_has_passed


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

        allowed_statuses = {
            "open", "upcoming", "expired", "closed", "date_not_published",
            "permanent_confirmed", "partially_verified", "unconfirmed",
            "to_verify",
        }
        if scholarship.status not in allowed_statuses:
            errors.append("Statut invalide")

        if scholarship.deadline:

            try:
                if deadline_has_passed(
                    scholarship.deadline,
                    scholarship.deadline_time,
                    scholarship.deadline_timezone,
                ):
                    scholarship.status = "expired"
                    errors.append("Date limite dépassée")

            except (TypeError, ValueError, OverflowError):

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
