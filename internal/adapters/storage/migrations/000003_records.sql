CREATE TABLE research_records (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    from_id TEXT REFERENCES research_records(id),
    to_id TEXT REFERENCES research_records(id),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    archived INTEGER NOT NULL CHECK (archived IN (0, 1))
) STRICT;

CREATE INDEX research_incoming ON research_records(to_id, archived, id);
CREATE INDEX research_kind ON research_records(kind, archived, id);

CREATE TABLE research_changes (
    sequence INTEGER PRIMARY KEY,
    actor TEXT NOT NULL,
    operation TEXT NOT NULL,
    request_key TEXT NOT NULL,
    request BLOB NOT NULL,
    record_id TEXT NOT NULL REFERENCES research_records(id),
    revision INTEGER NOT NULL,
    snapshot BLOB NOT NULL,
    changed_at TEXT NOT NULL,
    UNIQUE (actor, operation, request_key),
    UNIQUE (record_id, revision)
) STRICT;
