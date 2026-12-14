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

    source_country: Optional[str] = None

    host_country: Optional[str] = None

    funding_country: Optional[str] = None

    target_country: Optional[str] = None

    level_origin: Optional[str] = None

    source_name: Optional[str] = None

    eligible_countries: Optional[str] = None

    mali_eligible: Optional[bool] = None

    domain: Optional[str] = None

    eligibility: Optional[str] = None

    benefits: Optional[str] = None

    funding_coverage: Optional[str] = None

    duration: Optional[str] = None

    academic_year: Optional[str] = None

    age_limit: Optional[str] = None

    academic_requirements: Optional[str] = None

    experience_required: Optional[str] = None

    language_requirements: Optional[str] = None

    required_documents: Optional[str] = None

    application_route: Optional[str] = None

    deadline: Optional[str] = None

    deadline_time: Optional[str] = None

    deadline_timezone: Optional[str] = None

    deadline_context: Optional[str] = None

    semantic_key: Optional[str] = None

    related_urls: List[str] = field(default_factory=list)

    related_sources: List[dict] = field(default_factory=list)

    published_at: Optional[str] = None

    status: str = "to_verify"

    is_opportunity: bool = True

    page_type: str = "scholarship"

    opened_at: Optional[str] = None

    application_open_date: Optional[str] = None

    application_windows: List[dict] = field(default_factory=list)

    official_source_url: Optional[str] = None

    source_document_url: Optional[str] = None

    source_conflicts: List[str] = field(default_factory=list)

    detected_at: Optional[str] = None

    last_checked: Optional[str] = None

    last_verified_at: Optional[str] = None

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
            "source_country": self.source_country,
            "host_country": self.host_country,
            "funding_country": self.funding_country,
            "target_country": self.target_country,
            "level_origin": self.level_origin,
            "source_name": self.source_name,
            "eligible_countries": self.eligible_countries,
            "mali_eligible": self.mali_eligible,
            "domain": self.domain,
            "eligibility": self.eligibility,
            "benefits": self.benefits,
            "funding_coverage": self.funding_coverage,
            "duration": self.duration,
            "academic_year": self.academic_year,
            "age_limit": self.age_limit,
            "academic_requirements": self.academic_requirements,
            "experience_required": self.experience_required,
            "language_requirements": self.language_requirements,
            "required_documents": self.required_documents,
            "application_route": self.application_route,
            "deadline": self.deadline,
            "deadline_time": self.deadline_time,
            "deadline_timezone": self.deadline_timezone,
            "deadline_context": self.deadline_context,
            "semantic_key": self.semantic_key,
            "related_urls": self.related_urls,
            "related_sources": self.related_sources,
            "published_at": self.published_at,
            "status": self.status,
            "is_opportunity": self.is_opportunity,
            "page_type": self.page_type,
            "opened_at": self.opened_at,
            "application_open_date": self.application_open_date,
            "application_windows": self.application_windows,
            "official_source_url": self.official_source_url,
            "source_document_url": self.source_document_url,
            "source_conflicts": self.source_conflicts,
            "detected_at": self.detected_at,
            "last_checked": self.last_checked,
            "last_verified_at": self.last_verified_at,
            "content_hash": self.content_hash,
            "confidence": self.confidence,
        }