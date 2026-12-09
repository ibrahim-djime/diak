from app.services.identity import make_opportunity_id


class Deduplicator:

    def make_id(self, scholarship):
        return make_opportunity_id(
            scholarship.source_id,
            scholarship.title,
            scholarship.application_url,
        )

    def unique(self, scholarships):
        ordered = sorted(
            scholarships,
            key=lambda s: (
                1 if (s.deadline) else 0,
                1 if (s.funding and s.funding != "unknown") else 0,
                s.confidence or 0.0,
            ),
            reverse=True,
        )

        result = []
        seen = set()
        for scholarship in ordered:
            identifier = self.make_id(scholarship)
            if identifier in seen:
                continue
            seen.add(identifier)
            result.append(scholarship)
        return result
