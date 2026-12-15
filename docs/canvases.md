# Canvas revisions

Project format 7 adds one append-only SQLite table in migration 000007. A canvas ID belongs to one project. Its revision counter is separate from the project title and the research records. Keep workspace cameras and pane layouts outside the board. See [the upgrade and recovery procedure](project-storage.md#recovery).

## Save an edit

Choose a unique canvas ID and a fresh project-wide request key. Use expected revision zero to create the board. Save the whole document for each subsequent edit with the current revision. The adapter checks the document and its targets before publishing one row. A failed operation leaves the old revision intact. After a lost reply, retry the same edit with its original key. A repeat returns the original revision, which may have since been superseded. Reread before starting another edit. Reusing the key for a different request fails.

Use revision zero to read the latest document. A positive revision reads that specific version. To undo, save a prior document against the current revision with a new key. This creates a new revision. Shared note edits and the original files stay untouched. To copy a board, save its document with a new ID at revision zero. The copy still points to the same project objects. There is no archive or history pruning operation yet. Each revision consumes up to 1 MiB of encoded document data plus index and row overhead.

## Document rules

- A title contains 1 to 256 UTF-8 bytes. Items and edges are required arrays. The limits are 512 placements and 1,024 connectors. IDs start with an ASCII letter or digit and permit letters, digits, dot, underscore and hyphen up to 96 characters. Placement and edge IDs are unique within a board.
- Coordinates are absolute integers from −1,000,000 to 1,000,000. Positive x points right and positive y points down. One unit equals a CSS pixel at 100% zoom. Sizes are 48 to 32,768 units. Items are ordered back to front. An optional parent names a section. Cycles are invalid. Move a group by updating each descendant once in the same edit. Reparenting alone preserves position.
- Text and section placements carry local text up to 4,096 bytes. A note placement holds only a project note ID. A passage placement holds a [versioned text locator](search.md#reopen-a-passage). The store checks the source, version, digest and length against acquisition metadata. The reader verifies the actual UTF-8 bytes on open. An unavailable file can still have a placement.
- A directed connector refers to two distinct placements. Its optional label is at most 256 bytes. Missing endpoints fail the entire edit. Remove incident lines in the same edit that removes a placement. A line has no effect on project relationships.

Run `make race PKG=./internal/adapters/storage`. The tests cover an interrupted insert, duplicate and concurrent edits, reopening, an intervening note edit, damaged data and the format 6 backup. Restoring an older metadata backup rolls back all project metadata. Keep source bytes with a separate backup.
