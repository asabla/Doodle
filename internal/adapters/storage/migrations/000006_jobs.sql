CREATE TABLE jobs (
    position INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    actor TEXT NOT NULL,
    request_key TEXT NOT NULL,
    class TEXT NOT NULL,
    input TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','running','completed','failed','cancelled')),
    attempt INTEGER NOT NULL DEFAULT 0,
    lease TEXT NOT NULL DEFAULT '',
    deadline INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
    checkpoint TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    chunks INTEGER NOT NULL DEFAULT 0,
    retryable INTEGER NOT NULL DEFAULT 0,
    UNIQUE (actor, request_key)
) STRICT;
CREATE INDEX job_schedule ON jobs(class, state, deadline, position);

CREATE TABLE job_events (
    sequence INTEGER PRIMARY KEY,
    job TEXT NOT NULL REFERENCES jobs(id),
    state TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    progress INTEGER NOT NULL
) STRICT;

CREATE TABLE job_chunks (
    job TEXT NOT NULL REFERENCES jobs(id),
    chunk INTEGER NOT NULL,
    content BLOB NOT NULL,
    PRIMARY KEY (job, chunk)
) STRICT;
