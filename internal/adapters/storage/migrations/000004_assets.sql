CREATE TABLE asset_versions (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    source_id TEXT NOT NULL REFERENCES research_records(id),
    acquisition TEXT UNIQUE,
    origin TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    digest TEXT,
    size INTEGER NOT NULL CHECK (size >= 0),
    parser TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    options TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('complete', 'failed')),
    CHECK ((status = 'complete' AND digest IS NOT NULL AND length(digest) = 64)
        OR (status = 'failed' AND digest IS NULL AND size = 0)),
    CHECK ((acquisition IS NOT NULL AND origin <> '' AND parser = '' AND status = 'complete')
        OR (acquisition IS NULL AND origin = '' AND parser <> '' AND parser_version <> ''))
) STRICT;

CREATE INDEX source_versions ON asset_versions(source_id, sequence);
CREATE INDEX referenced_bytes ON asset_versions(digest);

CREATE TABLE asset_inputs (
    result TEXT NOT NULL REFERENCES asset_versions(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    input TEXT NOT NULL REFERENCES asset_versions(id),
    PRIMARY KEY (result, position)
) STRICT;

CREATE INDEX derived_from ON asset_inputs(input);
