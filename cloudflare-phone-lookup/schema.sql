CREATE TABLE IF NOT EXISTS phone_index (
    phone_hash TEXT PRIMARY KEY,
    uid TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS request_limits (
    key TEXT PRIMARY KEY,
    minute_bucket INTEGER NOT NULL,
    minute_count INTEGER NOT NULL,
    day_bucket INTEGER NOT NULL,
    day_count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS phone_index_enabled_hash
    ON phone_index (phone_hash, enabled);
