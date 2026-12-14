import os
from dotenv import load_dotenv

load_dotenv()


def _int(name, default):
    try:
        return int(os.getenv(name, str(default)).strip())
    except (TypeError, ValueError):
        return default


def _float(name, default):
    try:
        return float(os.getenv(name, str(default)).strip())
    except (TypeError, ValueError):
        return default


class Settings:

    PROJECT_ID = os.getenv(
        "FIREBASE_PROJECT_ID",
        "lumina-analytics"
    ).strip()

    FIREBASE_PROJECT_ID = PROJECT_ID

    FIREBASE_SERVICE_ACCOUNT = os.getenv(
        "FIREBASE_SERVICE_ACCOUNT",
        "./firebase-service-account.json"
    ).strip()

    FIRESTORE_COLLECTION = os.getenv(
        "FIRESTORE_COLLECTION",
        "bourses_auto"
    ).strip()

    HISTORICAL_DUMP = os.getenv(
        "HISTORICAL_DUMP",
        "./firestore_dump.json"
    ).strip()

    REQUEST_TIMEOUT = _int("REQUEST_TIMEOUT", 20)

    REQUEST_RETRIES = _int("REQUEST_RETRIES", 2)

    RETRY_BACKOFF_SECONDS = _float("RETRY_BACKOFF_SECONDS", 1.0)

    MAX_CRAWL_DEPTH = _int("MAX_CRAWL_DEPTH", 2)

    MAX_CHILD_PAGES_PER_SOURCE = _int("MAX_CHILD_PAGES_PER_SOURCE", 25)

    SOURCE_WORKERS = _int("SOURCE_WORKERS", 8)

    GLOBAL_TIMEOUT_SECONDS = _int("GLOBAL_TIMEOUT_SECONDS", 900)

    POLITE_DELAY_MIN = _float("POLITE_DELAY_MIN", 1.0)

    POLITE_DELAY_MAX = _float("POLITE_DELAY_MAX", 2.0)

    RESPECT_ROBOTS_TXT = os.getenv(
        "RESPECT_ROBOTS_TXT",
        "true"
    ).strip().lower() == "true"

    USER_AGENT = os.getenv(
        "USER_AGENT",
        (
            "Lumesys Scholarship Collector/1.0 "
            "(https://lumesys.vercel.app)"
        )
    ).strip()

    ENABLE_BROWSER = os.getenv(
        "ENABLE_BROWSER",
        "false"
    ).strip().lower() == "true"


settings = Settings()
