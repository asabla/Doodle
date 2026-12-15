CREATE TABLE canvas_revisions (
    canvas_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    request_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    document BLOB NOT NULL,
    digest BLOB NOT NULL CHECK(length(digest) = 32),
    PRIMARY KEY (canvas_id, revision)
) STRICT;
