"""Accès Firestore avec verrou d'écriture absolu.

Aucune écriture n'est possible tant que la variable d'environnement
d'autorisation explicite n'est pas définie avec la valeur attendue.
Ce verrou est indépendant du paramètre --dry_run et s'applique ici,
dans le code d'enregistrement lui-même.
"""
import json
import os
from datetime import datetime, timezone

import firebase_admin
from firebase_admin import credentials
from firebase_admin import firestore

from app.config.settings import settings
from app.services.identity import (
    legacy_deduplicator_id,
    legacy_document_id,
    make_opportunity_id,
)
from app.services.normalizer import deadline_has_passed
from app.utils.logging import setup_logging

logger = setup_logging()

WRITE_UNLOCK_ENV = "LUMESYS_ALLOW_FIRESTORE_WRITES"
WRITE_UNLOCK_VALUE = "ENABLE_LUMESYS_FIRESTORE_WRITES"

# Champs que le collecteur est autorisé à actualiser.
COLLECTOR_FIELDS = frozenset({
    "title", "organization", "source_id", "source_url", "application_url",
    "description", "level", "level_origin", "funding", "country",
    "country_origin", "source_country", "host_country", "funding_country",
    "target_country", "source_name", "eligible_countries", "mali_eligible",
    "application_windows", "domain",
    "eligibility", "benefits", "funding_coverage", "duration",
    "academic_year", "age_limit", "academic_requirements",
    "experience_required", "language_requirements", "required_documents",
    "application_route", "deadline", "deadline_time", "deadline_timezone",
    "deadline_context", "opened_at", "application_open_date",
    "published_at", "official_source_url", "source_document_url",
    "source_conflicts", "semantic_key", "related_urls", "related_sources",
    "status", "content_hash", "confidence", "page_type", "is_opportunity",
    "last_checked", "last_verified_at", "published",
})


class FirestoreWriteBlocked(RuntimeError):
    pass


def writes_allowed():
    value = os.getenv(WRITE_UNLOCK_ENV, "").strip()
    return value == WRITE_UNLOCK_VALUE


class FirestoreService:

    def __init__(self):
        self.db = None
        self.collection = None
        self._offline_docs = None

        if not firebase_admin._apps:
            inline = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
            if inline:
                # Secret GitHub : aucune clé n'est écrite dans le dépôt.
                cred = credentials.Certificate(json.loads(inline))
            else:
                service_account_path = settings.FIREBASE_SERVICE_ACCOUNT
                if not service_account_path:
                    raise RuntimeError(
                        "FIREBASE_SERVICE_ACCOUNT n'est pas configuré."
                    )
                candidates = []
                if os.path.isabs(service_account_path):
                    candidates.append(service_account_path)
                else:
                    candidates.append(os.path.abspath(service_account_path))
                    project_root = os.path.dirname(
                        os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
                    )
                    candidates.append(os.path.join(project_root, service_account_path))
                    candidates.append(
                        os.path.join(project_root, "firebase-service-account.json")
                    )
                resolved = next((c for c in candidates if os.path.isfile(c)), None)
                if resolved is None:
                    raise FileNotFoundError(
                        "Fichier Firebase introuvable. Chemins testés : "
                        + ", ".join(candidates)
                    )
                cred = credentials.Certificate(resolved)
            firebase_admin.initialize_app(
                cred, {"projectId": settings.PROJECT_ID}
            )

        self.db = firestore.client()
        self.collection = self.db.collection(settings.FIRESTORE_COLLECTION)

    @classmethod
    def from_snapshot(cls, path):
        """Service hors ligne basé sur un dump local : aucune connexion."""
        obj = cls.__new__(cls)
        obj.db = None
        obj.collection = None
        with open(path, "r", encoding="utf-8") as handle:
            docs = json.load(handle)
        obj._offline_docs = {
            str(doc.get("_id")): doc for doc in docs if doc.get("_id")
        }
        return obj

    @classmethod
    def offline_empty(cls):
        obj = cls.__new__(cls)
        obj.db = None
        obj.collection = None
        obj._offline_docs = {}
        return obj

    @staticmethod
    def _now():
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _clean(data):
        return {
            key: value for key, value in data.items()
            if value is not None and value != "" and value != []
        }

    def _candidate_ids(self, scholarship):
        return [
            make_opportunity_id(
                scholarship.source_id,
                scholarship.title,
                scholarship.application_url,
            ),
            legacy_document_id(
                scholarship.source_id,
                scholarship.title,
                scholarship.application_url,
            ),
            legacy_deduplicator_id(scholarship.source_id, scholarship.title),
        ]

    def _read_document(self, document_id):
        if self._offline_docs is not None:
            doc = self._offline_docs.get(document_id)
            return (document_id, dict(doc)) if doc else None
        if self.collection is None:
            return None
        snapshot = self.collection.document(document_id).get()
        if snapshot.exists:
            return document_id, snapshot.to_dict()
        return None

    def find_existing(self, scholarship):
        """Recherche le nouvel identifiant puis les identifiants historiques."""
        identifiers = self._candidate_ids(scholarship)
        for index, document_id in enumerate(identifiers):
            found = self._read_document(document_id)
            if found:
                match_type = "nouvel_identifiant" if index == 0 else "identifiant_historique"
                return found[0], found[1], match_type
        return identifiers[0], None, "nouveau_document"

    @staticmethod
    def merge_preserving(existing, data):
        """N'actualise que les champs collector, sans écraser les autres.

        Une valeur vide n'efface jamais une valeur existante. Le statut
        manuel (open/closed) est prioritaire sur le statut calculé.
        """
        result = dict(existing or {})
        for key, value in data.items():
            if key not in COLLECTOR_FIELDS:
                continue
            if value is None or value == "" or value == []:
                continue
            if key == "status" and result.get("status") not in (
                None, "", "unknown", "to_verify"
            ):
                continue
            result[key] = value
        return result

    def plan(self, scholarship):
        """Prépare le document qui serait enregistré, sans aucune écriture."""
        document_id, existing, match_type = self.find_existing(scholarship)
        data = self._clean(scholarship.to_dict())
        data["last_checked"] = self._now()
        data["published"] = True
        if existing and existing.get("detected_at"):
            data["detected_at"] = existing["detected_at"]
        else:
            data["detected_at"] = self._now()
        if existing:
            final_data = self.merge_preserving(existing, data)
        else:
            final_data = self._clean(data)
            final_data["status"] = final_data.get("status") or "to_verify"
        return {
            "document_id": document_id,
            "match_type": match_type,
            "existing_document": existing is not None,
            "fields": final_data,
        }

    def reclassify_expired_existing(self, apply=False):
        """Find past-deadline records and optionally remove them from publication."""
        if self._offline_docs is not None:
            documents = self._offline_docs.items()
        elif self.collection is not None:
            documents = (
                (snapshot.id, snapshot.to_dict() or {})
                for snapshot in self.collection.stream()
            )
        else:
            raise RuntimeError("Firestore non initialisé.")

        candidates = []
        for document_id, data in documents:
            if data.get("status") in ("expired", "closed"):
                continue
            deadline = data.get("deadline")
            if not deadline:
                continue
            try:
                expired = deadline_has_passed(
                    deadline,
                    data.get("deadline_time"),
                    data.get("deadline_timezone"),
                )
            except (TypeError, ValueError, OverflowError):
                logger.warning(
                    "Échéance historique illisible; document non modifié: %s",
                    document_id,
                )
                continue
            if not expired:
                continue
            candidate = {
                "document_id": document_id,
                "title": data.get("title"),
                "deadline": str(deadline),
                "status": data.get("status"),
            }
            candidates.append(candidate)
        if apply and candidates:
            if not writes_allowed():
                raise FirestoreWriteBlocked(
                    "Reclassification Firestore refusée : "
                    "LUMESYS_ALLOW_FIRESTORE_WRITES n'autorise pas les écritures."
                )
            if self.collection is None:
                raise RuntimeError(
                    "Reclassification impossible depuis un instantané hors ligne."
                )
            for candidate in candidates:
                document_id = candidate["document_id"]
                self.collection.document(document_id).set({
                    "status": "expired",
                    "published": False,
                    "last_checked": self._now(),
                    "last_verified_at": self._now(),
                }, merge=True)
        return candidates

    def save(self, scholarship):
        """Écrit une opportunité.

        Le verrou est vérifié avant tout appel au client Firestore : sans
        autorisation explicite, la méthode refuse et journalise le refus.
        """
        if not writes_allowed():
            message = (
                "ECRITURE FIRESTORE REFUSEE : variable d'autorisation absente "
                "ou invalide (%s). Aucune écriture effectuée." % WRITE_UNLOCK_ENV
            )
            logger.warning(message)
            raise FirestoreWriteBlocked(message)

        plan = self.plan(scholarship)
        if self.collection is None:
            raise RuntimeError(
                "Firestore non initialisé : service hors ligne, aucune écriture possible."
            )
        self.collection.document(plan["document_id"]).set(
            plan["fields"], merge=True
        )
        return plan["document_id"]
