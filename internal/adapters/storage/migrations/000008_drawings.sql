-- Format 8 extends the JSON stored in canvas_revisions. Check the existing
-- columns without copying any payload. The migration runner advances
-- user_version so older writers reject the project before opening a board.
SELECT canvas_id, revision, request_key, title, document, digest
FROM canvas_revisions LIMIT 0;
