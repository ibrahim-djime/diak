import hashlib
import re

from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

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
    "open for application",
    "open for applications",
    "open until",
    "currently open",
    "open from",
    "now open",
    "open for applications",
    "open applications",
    "apply now",
    "apply today",
    "apply",
    "accepting applications",
    "applications accepted",
    "currently open",
    "open for application",
    "open for applications",
    "open from",
    "open until",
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
        "currently open",
        "currently accepting applications",
        "now open",
        "open until",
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
        "will open on",
        "applications will open",
        "candidatures débuteront",
        "candidatures ouvriront",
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

    deadline_label = (
        r"(?:"
        r"deadline for the reception of applications(?: by [^:]{0,80})?"
        r"|application closing date"
        r"|application deadline"
        r"|applications close(?:s|d)?(?: on)?"
        r"|closing date"
        r"|open until"
        r"|close by"
        r"|deadline to submit"
        r"|applications must be submitted by"
        r"|apply by"
        r"|no later than"
        r"|last date"
        r"|deadline"
        r"|au plus tard(?: le)?"
        r"|date limite de dépôt"
        r"|date limite"
        r"|date de clôture"
        r"|date de fermeture"
        r"|avant le"
        r")"
    )

    deadline_date_prefix = (
        deadline_label
        + r"\s*[:\-]?\s*"
        + r"(?:(?:is|are)\s+(?:set|fixed)\s+(?:for|on)\s+|"
        + r"is\s+|"
        + r"est\s+(?:(?:fixée|fixé|fixe)\s+)?(?:au|à|le)\s+|"
        + r"sera\s+(?:(?:fixée|fixé|fixe)\s+)?(?:au|à|le)\s+)?"
    )
    patterns = [
        deadline_date_prefix
        + r"(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})",

        deadline_date_prefix
        + r"([A-Za-z]+\s+\d{1,2},?\s+\d{4})",

        deadline_date_prefix
        + r"(\d{1,2}\s+[A-Za-z]+\s+\d{4})",

        deadline_date_prefix
        + r"(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|"
        + r"lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+)?"
        + r"(\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+\d{4})",

        deadline_date_prefix
        + r"(\d{4}-\d{2}-\d{2})",
    ]

    candidates = []
    for pattern in patterns:
        for match in re.finditer(pattern, compact, flags=re.IGNORECASE):
            parsed = dateparser.parse(
                match.group(1).strip(),
                languages=["en", "fr"],
                settings={
                    "DATE_ORDER": "DMY",
                    "PREFER_DAY_OF_MONTH": "first",
                    "RETURN_AS_TIMEZONE_AWARE": False,
                },
            )
            if parsed:
                candidates.append(parsed.date())

    for window in detect_application_windows(compact):
        funding_note = (window.get("funding_note") or "").lower()
        if (
            window.get("end_date")
            and "no erasmus mundus scholarships" not in funding_note
            and "no scholarship" not in funding_note
            and "self-funded" not in funding_note
            and "self funded" not in funding_note
            and "external funding only" not in funding_note
        ):
            candidates.append(dateparser.parse(window["end_date"]).date())

    if not candidates:
        return None
    today = datetime.now(ZoneInfo("Africa/Bamako")).date()
    future = [candidate for candidate in candidates if candidate >= today]
    return min(future or candidates).isoformat()


def detect_application_windows(text):
    if not text:
        return []
    clean = clean_text(text)
    labels = re.compile(
        r"\b(first call|second call|first round|second round|"
        r"window\s*#?\s*\d+|application window\s*#?\s*\d+|round\s*\d+|"
        r"première période|deuxième période|premier appel|deuxième appel)\b",
        flags=re.IGNORECASE,
    )
    date_token = (
        r"(?:\d{4}-\d{2}-\d{2}|"
        r"\d{1,2}[/-]\d{1,2}[/-]\d{4}|"
        r"\d{1,2}(?:er)?\s+[A-Za-zÀ-ÿ]+(?:\s+20\d{2})?|"
        r"[A-Za-zÀ-ÿ]+\s+\d{1,2}(?:,?\s+20\d{2})?|"
        r"[A-Za-zÀ-ÿ]+\s+20\d{2})"
    )
    range_pattern = re.compile(
        r"(?P<start>" + date_token + r")\s*"
        r"(?:to|through|until|au|[-–])\s*"
        r"(?P<end>" + date_token + r")",
        flags=re.IGNORECASE,
    )
    windows = []
    for label_match in labels.finditer(clean):
        next_label = labels.search(clean, label_match.end())
        segment_end = next_label.start() if next_label else label_match.end() + 500
        segment = clean[label_match.end():min(
            segment_end, label_match.end() + 500
        )]
        date_range = range_pattern.search(segment)
        if not date_range:
            continue
        start_raw = re.sub(
            r"\b(\d{1,2})er\b", r"\1", date_range.group("start").strip()
        )
        end_raw = re.sub(
            r"\b(\d{1,2})er\b", r"\1", date_range.group("end").strip()
        )
        end_date = dateparser.parse(
            end_raw,
            languages=["en", "fr"],
            settings={"DATE_ORDER": "DMY"},
        )
        if not end_date:
            continue
        if not re.search(r"20\d{2}", start_raw):
            start_raw = "%s %s" % (start_raw, end_date.year)
        start_date = dateparser.parse(
            start_raw,
            languages=["en", "fr"],
            settings={"DATE_ORDER": "DMY"},
        )
        if not start_date:
            continue
        if start_date.date() > end_date.date():
            start_date = start_date.replace(year=end_date.year - 1)
        context = segment[date_range.end():date_range.end() + 140]
        funding_note = context.strip()[:220] or None
        windows.append({
            "name": label_match.group(1).strip(),
            "start_date": start_date.date().isoformat(),
            "end_date": end_date.date().isoformat(),
            "funding_note": funding_note,
        })
    return sorted(windows, key=lambda window: window["start_date"])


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
    "ghanaian": "Ghana",
    "india": "Inde", "inde": "Inde",
    "italie": "Italie", "italy": "Italie",
    "japon": "Japon", "japan": "Japon",
    "kenya": "Kenya",
    "kenyan": "Kenya",
    "mali": "Mali", "malian": "Mali", "malien": "Mali", "malienne": "Mali",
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
    "international students", "international applicants", "all nationalities",
    "nationalité malienne", "malian nationals", "african citizens",
    "citizen of an african country", "citizens of an african country",
    "citizens of african countries",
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
        r"applications?\s+(?:for\s+[^.]{1,60}\s+)?will\s+open\s+on\s+"
        r"([A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+20\d{2}|\d{4}-\d{2}-\d{2})",
        r"applications?\s+(?:are\s+)?open\s+(?:on|from|starting\s+on)\s+"
        r"([A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+20\d{2}|\d{4}-\d{2}-\d{2})",
        r"applications?\s+(?:are\s+)?open\s+starting\s+"
        r"([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-z]+\s+20\d{2}|\d{4}-\d{2}-\d{2})",
        r"(?:application period\s+)?opens?\s+on\s+"
        r"([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-z]+\s+20\d{2}|\d{4}-\d{2}-\d{2})",
        r"candidatures?\s+(?:débuteront|ouvriront|commenceront)\s+(?:le\s+)?"
        r"([A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+20\d{2})",
        r"candidatures?[^.]{0,100}?(?:débuteront|ouvriront|commenceront)\s+(?:le|en)\s+"
        r"([A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+20\d{2})",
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


def detect_deadline_time(text, deadline_date=None):
    """Extrait l'heure et le fuseau uniquement s'ils suivent une échéance."""
    if not text:
        return None, None

    clean = clean_text(text)
    label_pattern = re.compile(
        r"deadline|closing date|date limite|date de clôture|"
        r"applications? close(?:s|d)?(?: on)?|closes on|"
        r"apply by|open until|no later than|au plus tard",
        flags=re.IGNORECASE,
    )
    date_pattern = re.compile(
        r"\b(?:\d{1,2}[/-]\d{1,2}[/-]20\d{2}|"
        r"\d{4}-\d{2}-\d{2}|"
        r"[A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+20\d{2}|"
        r"\d{1,2}\s+[A-Za-zÀ-ÿ]+\s+20\d{2})\b",
        flags=re.IGNORECASE,
    )
    for label in label_pattern.finditer(clean):
        context = clean[label.end():label.end() + 180]
        date_match = date_pattern.search(context)
        if deadline_date:
            if not date_match:
                continue
            parsed_date = dateparser.parse(
                date_match.group(0),
                languages=["en", "fr"],
                settings={"DATE_ORDER": "DMY"},
            )
            if (
                not parsed_date
                or parsed_date.date().isoformat() != deadline_date
            ):
                continue
        if date_match:
            remaining_context = context[date_match.end():]
            next_date = date_pattern.search(remaining_context)
            context = (
                remaining_context[:next_date.start()]
                if next_date else remaining_context
            )

        timezone_match = re.search(
            r"\b(CET|CEST|UTC(?:[+-]\d{1,2}(?::\d{2})?)?|"
            r"Beijing time|China standard time|"
            r"heure de Pékin|heure de Beijing|heure de Chine)\b",
            context,
            flags=re.IGNORECASE,
        )
        timezone_name = timezone_match.group(1) if timezone_match else None
        if timezone_name and timezone_name.lower().startswith("heure de"):
            timezone_name = "Beijing time"
        match = re.search(
            r"\b(?:at|à|before)?\s*(\d{1,2})"
            r"(?:(?::|\s*h\s*)(\d{2}))?\s*"
            r"(a\.?m\.?|p\.?m\.?)?\s*"
            r"(CET|CEST|UTC(?:[+-]\d{1,2}(?::\d{2})?)?|"
            r"Beijing time|China standard time|"
            r"heure de Pékin|heure de Beijing|heure de Chine)?\b",
            context,
            flags=re.IGNORECASE,
        )
        if not match:
            return None, timezone_name.upper() if timezone_name else None

        hour = int(match.group(1))
        minute = int(match.group(2) or 0)
        meridiem = (match.group(3) or "").lower().replace(".", "")
        if meridiem == "pm" and hour < 12:
            hour += 12
        elif meridiem == "am" and hour == 12:
            hour = 0
        if hour > 23 or minute > 59:
            return None, None

        match_timezone = match.group(4)
        if match_timezone:
            timezone_name = match_timezone
            if timezone_name.lower().startswith("heure de"):
                timezone_name = "Beijing time"
        timezone_name = timezone_name.upper() if timezone_name else None
        return "%02d:%02d" % (hour, minute), timezone_name
    return None, None


def _country_after_context(text, contexts):
    clean = clean_text(text)
    for context in contexts:
        match = re.search(context, clean, flags=re.IGNORECASE)
        if not match:
            continue
        excerpt = clean[match.end():match.end() + 100].lower()
        for key, country in COUNTRY_KEYWORDS.items():
            if re.search(r"\b" + re.escape(key) + r"\b", excerpt):
                return country
    return None


def deadline_has_passed(deadline, deadline_time=None, deadline_timezone=None, now=None):
    if not deadline:
        return False
    parsed_deadline = dateparser.parse(str(deadline))
    if parsed_deadline is None:
        return False

    zone_name = (deadline_timezone or "").upper()
    if zone_name in ("CET", "CEST"):
        deadline_zone = ZoneInfo("Europe/Paris")
    elif zone_name in ("BEIJING TIME", "CHINA STANDARD TIME"):
        deadline_zone = ZoneInfo("Asia/Shanghai")
    elif zone_name.startswith("UTC+") or zone_name.startswith("UTC-"):
        offset = zone_name[3:]
        sign = 1 if offset[0] == "+" else -1
        parts = offset[1:].split(":")
        hours = int(parts[0])
        minutes = int(parts[1]) if len(parts) > 1 else 0
        deadline_zone = timezone(sign * timedelta(hours=hours, minutes=minutes))
    else:
        deadline_zone = ZoneInfo("Africa/Bamako")

    if deadline_time:
        try:
            hour, minute = map(int, deadline_time.split(":"))
            cutoff_time = time(hour, minute)
        except (ValueError, TypeError) as exc:
            raise ValueError("heure limite invalide") from exc
    else:
        cutoff_time = time(23, 59, 59)

    deadline_at = datetime.combine(
        parsed_deadline.date(), cutoff_time, deadline_zone
    )
    current_time = now or datetime.now(deadline_zone)
    if current_time.tzinfo is None:
        current_time = current_time.replace(tzinfo=deadline_zone)
    else:
        current_time = current_time.astimezone(deadline_zone)
    return current_time > deadline_at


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
        deadline_time, deadline_timezone = (
            detect_deadline_time(main, deadline_date=deadline)
            if deadline else (None, None)
        )
        if deadline and main != text:
            fallback_time, fallback_timezone = detect_deadline_time(
                text, deadline_date=deadline
            )
            deadline_time = deadline_time or fallback_time
            deadline_timezone = deadline_timezone or fallback_timezone
        application_windows = (
            detect_application_windows(main)
            or detect_application_windows(text)
        )

        # ----------------------------------------------------
        # Une date dépassée ferme automatiquement l'offre.
        # ----------------------------------------------------

        opening_date = (
            parse_published_at(opened_at) or detect_opened_at(main)
        )
        today = datetime.now(ZoneInfo("Africa/Bamako")).date().isoformat()
        scholarship_windows = [
            window for window in application_windows
            if "no erasmus mundus scholarships"
            not in (window.get("funding_note") or "").lower()
            and "no scholarship"
            not in (window.get("funding_note") or "").lower()
            and "self-funded"
            not in (window.get("funding_note") or "").lower()
            and "self funded"
            not in (window.get("funding_note") or "").lower()
            and "external funding only"
            not in (window.get("funding_note") or "").lower()
        ]
        active_windows = [
            window for window in scholarship_windows
            if window["start_date"] <= today <= window["end_date"]
        ]
        future_windows = [
            window for window in scholarship_windows
            if window["start_date"] > today
        ]
        if active_windows:
            status = "open"
            opening_date = active_windows[0]["start_date"]
            deadline = active_windows[0]["end_date"]
        elif future_windows:
            status = "upcoming"
            opening_date = future_windows[0]["start_date"]
            deadline = future_windows[0]["end_date"]
        elif scholarship_windows:
            status = "expired"
        elif opening_date and opening_date > today:
            status = "upcoming"

        if (
            status == "unknown"
            and deadline
            and deadline >= today
            and any(marker in main.lower() for marker in (
                "call for applications", "appel à candidatures",
                "appel aux candidatures", "appel à candidature",
            ))
        ):
            status = "open"

        if deadline:
            if deadline_has_passed(deadline, deadline_time, deadline_timezone):
                status = "expired"

        # Un statut non déterminé est explicitement "à vérifier",
        # jamais une valeur invalide ni une date de publication inventée.
        if status == "unknown":
            status = "date_not_published" if not deadline else "partially_verified"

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

        host_country = _country_after_context(main, [
            r"\bhost country\b",
            r"\bcountry of study\b",
            r"\bstudy(?:ing)? in\b",
            r"\bstudies take place in\b",
            r"\bfor studies in\b",
            r"\bscholarships? (?:to study|in)\b",
            r"\bdestination(?: country)?\s*(?:is|:)?\b",
            r"\bétudes en\b",
            r"\bbourse(?:s)? pour des études en\b",
            r"\bpays de destination\s*(?:est|:)?\b",
        ])
        target_country = _country_after_context(main, [
            r"\btarget countries?\s*(?:are|:)?\b",
            r"\bapplicants? from\b",
            r"\bopen to citizens of\b",
            r"\bfor nationals of\b",
            r"\bnationality\b",
            r"\bnationalité\b",
            r"\bcandidats? (?:du|de la|des)\b",
            r"\bà destination des ressortissants\b",
        ])
        eligibility = _snippet_around(main, ELIGIBILITY_MARKERS)
        benefits = _snippet_around(main, BENEFIT_MARKERS)
        duration_match = re.search(
            r"\b(?:duration|durée)\s*(?:of|:|is)?\s*"
            r"([^.]{1,80}(?:years?|months?|ans|mois))",
            main,
            flags=re.IGNORECASE,
        )
        age_match = re.search(
            r"\b(?:maximum age|age limit|under the age of|"
            r"âge maximum|limite d'âge)\s*(?:is|of|:|de)?\s*"
            r"(\d{1,2}\s*(?:years?|ans)?)",
            main,
            flags=re.IGNORECASE,
        )
        experience = _snippet_around(main, [
            "professional experience", "work experience",
            "expérience professionnelle", "years of experience",
        ])
        language = _snippet_around(main, [
            "language requirements", "language proficiency",
            "english proficiency", "exigences linguistiques",
            "ielts", "toefl", "hsk",
        ])
        required_documents = _snippet_around(main, [
            "required documents", "supporting documents",
            "documents required", "pièces à fournir",
            "documents à fournir",
        ])
        application_route = _snippet_around(main, [
            "apply through", "applications must be submitted",
            "submit your application", "candidature auprès",
            "dossier doit être déposé",
        ])
        eligible_countries = _snippet_around(main, [
            "eligible countries", "pays éligibles", "countries eligible",
            "open to citizens", "japanese nationals",
            "international students", "international applicants",
            "all nationalities", "nationalité malienne",
            "malian nationals", "african citizens",
            "citizen of an african country", "citizens of an african country",
            "citizens of african countries",
        ])
        eligible_lower = (eligible_countries or "").lower()
        mali_eligible = None
        excludes_mali = re.search(
            r"(?:not eligible for|not open to|ineligible for|excluding|"
            r"except for|excludes?)\s+(?:the\s+)?mali\b|"
            r"\bmali\b[^.]{0,60}\bnot eligible|"
            r"\bmali(?:an)?\s+(?:citizens|nationals|applicants)\s+"
            r"(?:are\s+)?not eligible",
            eligible_lower,
        )
        if excludes_mali:
            mali_eligible = False
        elif any(term in eligible_lower for term in (
            "mali", "malian", "malien", "malienne",
        )):
            mali_eligible = True
        elif any(term in eligible_lower for term in (
            "all nationalities", "citizens of all countries",
            "applicants from all countries", "international students "
            "from all countries", "international applicants from all countries",
            "citizen of an african country", "citizens of an african country",
            "citizens of african countries",
        )):
            mali_eligible = True
        elif re.search(
            r"(?:only\s+)?japanese\s+(?:nationals|citizens|applicants)\s+only|"
            r"only\s+(?:for\s+)?japanese\s+(?:nationals|citizens|applicants)",
            eligible_lower,
        ):
            mali_eligible = False
        academic_year = None
        year_context = re.search(
            r"academic year|academic session|intake|cohort|"
            r"année universitaire|année académique",
            main,
            flags=re.IGNORECASE,
        )
        if year_context:
            year_match = re.search(
                r"\b(20\d{2}\s*[-/–]\s*20\d{2}|20\d{2})\b",
                main[year_context.end():year_context.end() + 120],
            )
            if year_match:
                academic_year = re.sub(r"\s+", "", year_match.group(1))

        return {
            "title": title,
            "organization": organization,
            "source_id": source_id,
            "source_url": source_url,
            "application_url": application_url,
            "description": description,
            "level": levels,
            "funding": funding,
            "country": host_country,
            "country_origin": "contenu contextuel" if host_country else None,
            "source_country": country,
            "host_country": host_country,
            "funding_country": _country_after_context(main, [
                r"\bfunded by the government of\b",
                r"\bgovernment of\b",
                r"\bfunding provided by\b",
                r"\bfinancé(?:e)? par le gouvernement du\b",
                r"\bfinancement du gouvernement de\b",
            ]),
            "target_country": target_country,
            "eligible_countries": eligible_countries,
            "mali_eligible": mali_eligible,
            "domain": detect_domain(main),
            "eligibility": eligibility,
            "benefits": benefits,
            "funding_coverage": benefits,
            "duration": duration_match.group(1).strip() if duration_match else None,
            "academic_year": academic_year,
            "age_limit": age_match.group(1).strip() if age_match else None,
            "academic_requirements": eligibility,
            "experience_required": experience,
            "language_requirements": language,
            "required_documents": required_documents,
            "application_route": application_route,
            "level_origin": "contenu principal" if levels else None,
            "deadline": deadline,
            "deadline_time": deadline_time,
            "deadline_timezone": deadline_timezone,
            "deadline_context": deadline_context or None,
            "opened_at": opening_date,
            "application_open_date": (
                opening_date
            ),
            "application_windows": application_windows,
            "published_at": parse_published_at(published_at),
            "status": status,
            "source_conflicts": [],
            "last_checked": now_iso(),
            "content_hash": hash_content(text),
            "confidence": round(
                confidence,
                2
            ),
        }