from dataclasses import dataclass, field
from typing import List, Optional


@dataclass
class Scholarship:
    title: str
    organization: str
    source_id: str
    source_url: str

    application_url: Optional[str] = None

    description: Optional[str] = None

    level: List[str] = field(
        default_factory=list
    )

    funding: str = "unknown"
    
    country: Optional[str] = None

    country_origin: Optional[str] = None

    level_origin: Optional[str] = None

    eligible_countries: Optional[str] = None

    domain: Optional[str] = None

    eligibility: Optional[str] = None

    benefits: Optional[str] = None

    deadline: Optional[str] = None

    deadline_context: Optional[str] = None

    semantic_key: Optional[str] = None

    related_urls: List[str] = field(default_factory=list)

    published_at: Optional[str] = None

    status: str = "to_verify"

    is_opportunity: bool = True

    page_type: str = "scholarship"

    opened_at: Optional[str] = None

    detected_at: Optional[str] = None

    last_checked: Optional[str] = None

    content_hash: Optional[str] = None

    confidence: float = 0.0

    def to_dict(self):
        return {
            "title": self.title,
            "organization": self.organization,
            "source_id": self.source_id,
            "source_url": self.source_url,
            "application_url": self.application_url,
            "description": self.description,
            "level": self.level,
            "funding": self.funding,
            "country": self.country,
            "country_origin": self.country_origin,
            "level_origin": self.level_origin,
            "eligible_countries": self.eligible_countries,
            "domain": self.domain,
            "eligibility": self.eligibility,
            "benefits": self.benefits,
            "deadline": self.deadline,
            "deadline_context": self.deadline_context,
            "semantic_key": self.semantic_key,
            "related_urls": self.related_urls,
            "published_at": self.published_at,
            "status": self.status,
            "is_opportunity": self.is_opportunity,
            "page_type": self.page_type,
            "opened_at": self.opened_at,
            "detected_at": self.detected_at,
            "last_checked": self.last_checked,
            "content_hash": self.content_hash,
            "confidence": self.confidence,
        }