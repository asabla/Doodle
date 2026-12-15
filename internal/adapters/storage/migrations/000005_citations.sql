CREATE TABLE citation_history (
    id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    parent INTEGER NOT NULL CHECK (parent >= 0 AND parent < revision),
    version_id TEXT NOT NULL REFERENCES asset_versions(id),
    selector BLOB NOT NULL,
    digest TEXT NOT NULL,
    quote TEXT NOT NULL,
    PRIMARY KEY (id, revision)
) STRICT;

CREATE INDEX citations_by_version ON citation_history(version_id, id, revision);
