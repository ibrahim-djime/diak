import hashlib
import re

from datetime import datetime, timezone, date

import dateparser


# ============================================================
# NIVEAUX D'ÉTUDES
# ============================================================

LEVEL_KEYWORDS = {
    "licence": [
        "bachelor",
        "bachelor's",
        "undergraduate",
        "licence",
        "bsc",
        "ba",
    ],
    "master": [
        "master",
        "master's",
        "msc",
        "ma",
        "graduate",
    ],
    "doctorat": [
        "phd",
        "ph.d",
        "ph.d.",
        "doctoral",
        "doctorate",
        "doctorat",
        "dphil",
    ],
}


# ============================================================
# FINANCEMENT COMPLET
# ============================================================

FULL_FUNDING = [
    "fully funded",
    "fully-funded",
    "full scholarship",
    "full funding",
    "fully financed",
    "fully-financed",
    "tuition and stipend",
    "tuition fees and stipend",
    "full tuition",
    "full tuition fees",
    "entièrement financé",
    "entièrement financée",
    "entièrement finance",
    "financement complet",
    "financement intégral",
    "bourse complète",
]


# ============================================================
# FINANCEMENT PARTIEL
# ============================================================

PARTIAL_FUNDING = [
    "partial funding",
    "partially funded",
    "partially-funded",
    "partial scholarship",
    "partially financed",
    "partially-financed",
    "partiellement financé",
    "partiellement financée",
    "financement partiel",
    "bourse partielle",
]


# ============================================================
# CANDIDATURE OUVERTE
# ============================================================

OPEN_KEYWORDS = [
    "applications are open",
    "application is open",
    "applications open",
    "application open",
    "now open",
    "open for applications",
    "open applications",
    "apply now",
    "apply today",
    "apply",
    "accepting applications",
    "applications accepted",
    "appel à candidatures ouvert",
    "appel à candidature ouvert",
    "candidatures ouvertes",
    "candidatures en cours",
    "postulez",
]


# ============================================================
# CANDIDATURE FERMÉE
# ============================================================

CLOSED_KEYWORDS = [
    "applications closed",
    "application closed",
    "closed for applications",
    "closed applications",
    "deadline has passed",
    "deadline passed",
    "no longer accepting applications",
    "application period has ended",
    "applications are no longer accepted",
    "candidatures closes",
    "candidatures clôturées",
    "candidatures terminées",
    "appel à candidatures clos",
    "appel à candidatures clôturé",
    "appel à candidatures terminé",
]


# ============================================================
# NETTOYAGE DU TEXTE
# ============================================================

def clean_text(text):
    """
    Nettoie les espaces multiples.
    """

    text = re.sub(
        r"\s+",
        " ",
        text or ""
    )

    return text.strip()


# ============================================================
# DÉTECTION DES NIVEAUX
# ============================================================

def detect_levels(text):
    """
    Détecte les niveaux d'études présents dans le texte.
    """

    text_lower = clean_text(text).lower()

    levels = []

    for level, keywords in LEVEL_KEYWORDS.items():

        if any(
            keyword in text_lower
            for keyword in keywords
        ):
            levels.append(level)

    return levels


# ============================================================
# DÉTECTION DU FINANCEMENT
# ============================================================

def detect_funding(text):
    """
    Détecte le type de financement.
    """

    text_lower = clean_text(text).lower()

    if any(
        keyword in text_lower
        for keyword in FULL_FUNDING
    ):
        return "total"

    if any(
        keyword in text_lower
        for keyword in PARTIAL_FUNDING
    ):
        return "partiel"

    return "unknown"


# ============================================================
# DÉTECTION DU STATUT
# ============================================================

def detect_status(text):
    """
    Détecte si les candidatures sont ouvertes ou fermées.
    """

    text_lower = clean_text(text).lower()

    if any(
        keyword in text_lower
        for keyword in CLOSED_KEYWORDS
    ):
        return "closed"

    strong_open = [
        "applications are open",
        "application is open",
        "applications open",
        "application open",
        "now open",
        "open for applications",
        "open applications",
        "apply now",
        "apply today",
        "accepting applications",
        "applications accepted",
        "candidatures ouvertes",
        "candidatures en cours",
        "appel à candidatures ouvert",
    ]

    if any(
        keyword in text_lower
        for keyword in strong_open
    ):
        return "open"

    upcoming_keywords = [
        "will open",
        "opens on",
        "opening soon",
        "upcoming",
        "bientôt ouvert",
        "ouverture prochaine",
        "à venir",
    ]

    if any(
        keyword in text_lower
        for keyword in upcoming_keywords
    ):
        return "upcoming"

    return "unknown"


# ============================================================
# DÉTECTION DE LA DATE LIMITE
# ============================================================

def detect_deadline(text):
    """
    Recherche une date limite de candidature.

    Formats pris en charge :

    30/09/2026
    30-09-2026
    September 30, 2026
    September 30 2026
    30 September 2026
    30 septembre 2026

    Retourne une date YYYY-MM-DD
    ou None.
    """

    if not text:
        return None

    text = clean_text(text)
    # Certaines pages insèrent des espaces dans les chiffres ("8 -2 4 February").
    compact = re.sub(r"(?<=\d)\s+(?=\d)", "", text)

    # Fin de fenêtre explicitement datée ("open from X to Y", "8-24 February").
    window_patterns = [
        r"open\s+from\s+.{0,60}?\s+to\s+([A-Za-z]+\s+\d{1,2},?\s+20\d{2})",
        r"(\d{1,2}\s*-\s*\d{1,2}\s+[A-Za-z]+\s+20\d{2})\s*:\s*application portal",
    ]
    for pattern in window_patterns:
        match = re.search(pattern, compact, flags=re.IGNORECASE)
        if match:
            raw = match.group(1)
            if "-" in raw and not re.match(r"\d{1,2}\s+[A-Za-z]", raw):
                raw = raw.split("-", 1)[1].strip()
            parsed = dateparser.parse(
                raw, languages=["en", "fr"],
                settings={"DATE_ORDER": "DMY"},
            )
            if parsed:
                return parsed.date().isoformat()

    deadline_label = (
        r"(?:"
        r"deadline for the reception of applications(?: by [^:]{0,80})?"
        r"|application closing date"
        r"|application deadline"
        r"|applications close(?:s|d)?(?: on)?"
        r"|closing date"
        r"|apply by"
        r"|no later than"
        r"|last date"
        r"|deadline"
        r"|date limite"
        r"|date de clôture"
        r"|date de fermeture"
        r"|avant le"
        r")"
    )

    patterns = [

        # 30/09/2026
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})",

        # September 30, 2026
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"([A-Za-z]+\s+\d{1,2},?\s+\d{4})",

        # 30 September 2026
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"(\d{1,2}\s+[A-Za-z]+\s+\d{4})",

        # 30 septembre 2026
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"(\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+\d{4})",

        # 2026-09-30
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"(\d{4}-\d{2}-\d{2})",
    ]

    for pattern in patterns:

        match = re.search(
            pattern,
            compact,
            flags=re.IGNORECASE
        )

        if not match:
            continue

        value = match.group(1).strip()

        parsed = dateparser.parse(
            value,
            languages=["en", "fr"],
            settings={
                "DATE_ORDER": "DMY",
                "PREFER_DAY_OF_MONTH": "first",
                "RETURN_AS_TIMEZONE_AWARE": False,
            },
        )

        if parsed:
            return parsed.date().isoformat()

    return None


# ============================================================
# HASH DU CONTENU
# ============================================================

def hash_content(text):
    """
    Génère une empreinte SHA-256 du contenu.
    """

    return hashlib.sha256(
        (text or "").encode("utf-8")
    ).hexdigest()


# ============================================================
# DATE / HEURE
# ============================================================

def now_iso():
    """
    Retourne la date et l'heure UTC.
    """

    return datetime.now(
        timezone.utc
    ).isoformat()


# ============================================================
# CHAMPS SUPPLEMENTAIRES
# ============================================================

COUNTRY_KEYWORDS = {
    "allemagne": "Allemagne", "germany": "Allemagne",
    "afrique du sud": "Afrique du Sud", "south africa": "Afrique du Sud",
    "australie": "Australie", "australia": "Australie",
    "belgique": "Belgique", "belgium": "Belgique",
    "cameroun": "Cameroun", "cameroon": "Cameroun",
    "chine": "Chine", "china": "Chine",
    "cote d'ivoire": "Côte d'Ivoire", "ivory coast": "Côte d'Ivoire",
    "egypte": "Égypte", "egypt": "Égypte",
    "espagne": "Espagne", "spain": "Espagne",
    "etats-unis": "États-Unis", "united states": "États-Unis",
    "france": "France",
    "ghana": "Ghana",
    "india": "Inde", "inde": "Inde",
    "italie": "Italie", "italy": "Italie",
    "japon": "Japon", "japan": "Japon",
    "kenya": "Kenya",
    "maroc": "Maroc", "morocco": "Maroc",
    "nigeria": "Nigeria",
    "pays-bas": "Pays-Bas", "netherlands": "Pays-Bas",
    "royaume-uni": "Royaume-Uni", "united kingdom": "Royaume-Uni", "uk": "Royaume-Uni",
    "russie": "Russie", "russia": "Russie",
    "senegal": "Sénégal", "sénégal": "Sénégal",
    "suede": "Suède", "sweden": "Suède",
    "suisse": "Suisse", "switzerland": "Suisse",
    "turquie": "Turquie", "turkey": "Turquie", "türkiye": "Turquie",
    "ukraine": "Ukraine",
}

DOMAIN_KEYWORDS = {
    "agriculture": "Agriculture", "agricultural": "Agriculture",
    "biotechnologie": "Biotechnologie", "biotechnology": "Biotechnologie",
    "droit": "Droit", "law": "Droit",
    "economie": "Économie", "economics": "Économie",
    "ingenierie": "Ingénierie", "engineering": "Ingénierie",
    "informatique": "Informatique", "computer science": "Informatique",
    "mathematiques": "Mathématiques", "mathematics": "Mathématiques",
    "medecine": "Médecine", "medicine": "Médecine",
    "sciences": "Sciences", "science": "Sciences",
    "developpement durable": "Développement durable",
    "sustainable development": "Développement durable",
    "climate": "Climat", "climat": "Climat",
}

ELIGIBILITY_MARKERS = [
    "eligib", "éligib", "eligibility criteria", "who can apply",
    "admission requirements", "conditions d'admission",
]

BENEFIT_MARKERS = [
    "fully funded", "full scholarship", "benefits", "avantages",
    "tuition fees", "stipend", "bourse complète", "financement",
]


def detect_country(text):
    lower = clean_text(text).lower()
    for key, value in COUNTRY_KEYWORDS.items():
        if key in lower:
            return value
    return None


def detect_domain(text):
    lower = clean_text(text).lower()
    for key, value in DOMAIN_KEYWORDS.items():
        if key in lower:
            return value
    return None


def _snippet_around(text, markers, limit=600):
    clean = clean_text(text)
    lower = clean.lower()
    for marker in markers:
        index = lower.find(marker)
        if index >= 0:
            return clean[index:index + limit].strip()
    return None


def parse_published_at(value):
    """N'accepte qu'une date réellement fournie et valide."""
    if not value:
        return None
    try:
        parsed = dateparser.parse(
            str(value),
            languages=["en", "fr"],
            settings={"DATE_ORDER": "DMY", "RETURN_AS_TIMEZONE_AWARE": False},
        )
        if parsed:
            return parsed.date().isoformat()
    except Exception:
        return None
    return None


def detect_opened_at(text):
    """Date d'ouverture explicitement annoncée, jamais une date limite."""
    if not text:
        return None
    clean = clean_text(text)
    patterns = [
        r"applications?\s+(?:are\s+)?open\s+starting\s+"
        r"([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{4}-\d{2}-\d{2})",
        r"opens?\s+on\s+([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{4}-\d{2}-\d{2})",
    ]
    for pattern in patterns:
        match = re.search(pattern, clean, flags=re.IGNORECASE)
        if match:
            parsed = dateparser.parse(
                match.group(1), languages=["en", "fr"],
                settings={"DATE_ORDER": "DMY"},
            )
            if parsed:
                return parsed.date().isoformat()
    return None


# ============================================================
# NORMALIZER
# ============================================================

class Normalizer:

    def normalize(
        self,
        *,
        title,
        organization,
        source_id,
        source_url,
        application_url,
        description,
        country,
        text,
        published_at=None,
        opened_at=None,
        main_text=None,
        country_origin=None,
        deadline_context=None,
    ):
        """
        Transforme les informations brutes en données normalisées.

        `main_text` est le contenu principal, sans navigation ni pied de page :
        les niveaux, le financement et l'éligibilité en sont extraits.
        """

        text = clean_text(text)
        main = clean_text(main_text or text)

        levels = detect_levels(main)
        lower_main = main.lower()
        # Un "bachelor's degree" dans les critères d'admission n'est pas le
        # niveau du programme : on ne conserve "licence" que si le programme
        # lui-même est décrit comme undergraduate/bachelor.
        if (
            "master" in levels
            and "licence" in levels
            and re.search(r"bachelor'?s degree", lower_main)
            and not re.search(
                r"bachelor'?s?\s+(?:programme|program|degree programme)",
                lower_main,
            )
        ):
            levels.remove("licence")

        funding = detect_funding(main)

        status = detect_status(main)

        deadline = detect_deadline(main) or detect_deadline(text)

        # ----------------------------------------------------
        # Une date dépassée ferme automatiquement l'offre.
        # ----------------------------------------------------

        if deadline:

            try:

                deadline_date = dateparser.parse(
                    deadline
                ).date()

                if deadline_date < date.today():
                    status = "closed"

            except Exception:
                pass

        # Un statut non déterminé est explicitement "à vérifier",
        # jamais une valeur invalide ni une date de publication inventée.
        if status == "unknown":
            status = "to_verify"

        # ----------------------------------------------------
        # SCORE DE CONFIANCE
        # ----------------------------------------------------

        confidence = 0.0

        if title:
            confidence += 0.20

        if application_url:
            confidence += 0.20

        if levels:
            confidence += 0.15

        if funding != "unknown":
            confidence += 0.15

        if deadline:
            confidence += 0.20

        if status != "to_verify":
            confidence += 0.10

        # ----------------------------------------------------
        # DONNÉES NORMALISÉES
        # ----------------------------------------------------

        return {
            "title": title,
            "organization": organization,
            "source_id": source_id,
            "source_url": source_url,
            "application_url": application_url,
            "description": description,
            "level": levels,
            "funding": funding,
            # Le pays configuré de la source est prioritaire : une mention
            # "India" dans les critères d'éligibilité n'est pas le pays
            # concerné par l'opportunité.
            "country": country or detect_country(text),
            "country_origin": (
                "configuration" if country else "contenu"
            ) if (country or detect_country(text)) else None,
            "eligible_countries": _snippet_around(main, [
                "eligible countries", "pays éligibles", "countries eligible",
                "open to citizens", "japanese nationals",
            ]),
            "domain": detect_domain(main),
            "eligibility": _snippet_around(main, ELIGIBILITY_MARKERS),
            "benefits": _snippet_around(main, BENEFIT_MARKERS),
            "level_origin": "contenu principal" if levels else None,
            "deadline": deadline,
            "deadline_context": deadline_context or None,
            "opened_at": parse_published_at(opened_at) or detect_opened_at(main),
            "published_at": parse_published_at(published_at),
            "status": status,
            "last_checked": now_iso(),
            "content_hash": hash_content(text),
            "confidence": round(
                confidence,
                2
            ),
        }