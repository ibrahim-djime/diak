"""Identifiant unique et normalisation d'URL partagés.

Une seule fonction d'identifiant est utilisée par le dédoublonnage,
la préparation des documents Firestore et la recherche d'un document
historique. Aucune écriture n'est effectuée ici.
"""
import hashlib
import re
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

TRACKING_PARAMS = {
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "utm_id", "gclid", "fbclid", "msclkid", "mc_cid", "mc_eid", "igshid",
    "ref", "source", "cmpid", "WT.mc_id",
}


def normalize_url(value):
    """Normalise une URL sans en modifier la signification.

    Supprime le fragment, les paramètres de suivi, le slash final inutile,
    met le domaine en minuscules et trie les paramètres restants.
    """
    if not value:
        return ""
    text = str(value).strip()
    try:
        parts = urlsplit(text)
    except ValueError:
        return text
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return text
    path = parts.path or "/"
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    query = [
        (key, val) for key, val in parse_qsl(parts.query, keep_blank_values=True)
        if key.lower() not in TRACKING_PARAMS
    ]
    query.sort()
    return urlunsplit((
        parts.scheme.lower(),
        parts.netloc.lower(),
        path,
        urlencode(query),
        "",
    ))


def normalize_title(title):
    text = (title or "").lower()
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def make_opportunity_id(source_id, title, application_url):
    """Identifiant stable d'une opportunité.

    L'URL officielle normalisée est prioritaire. En son absence, on utilise
    source_id + titre normalisé.
    """
    url = normalize_url(application_url)
    if url:
        base = url
    else:
        base = "|".join([str(source_id or ""), normalize_title(title)])
    return hashlib.sha256(base.lower().strip().encode("utf-8")).hexdigest()


def legacy_document_id(source_id, title, application_url):
    """Ancien identifiant Firestore, conservé uniquement pour rapprochement."""
    base = "|".join([
        str(source_id or ""),
        str(title or ""),
        str(application_url or ""),
    ])
    return hashlib.sha256(base.lower().strip().encode("utf-8")).hexdigest()


def legacy_deduplicator_id(source_id, title):
    """Ancien identifiant de dédoublonnage, conservé pour rapprochement."""
    base = "|".join([str(source_id or ""), normalize_title(title)])
    return hashlib.sha256(base.lower().strip().encode("utf-8")).hexdigest()
