# Reopen a reference

Format 5 adds an append-only citation history to the project. Each entry names one immutable asset version and its digest, selector and expected result. The application stores these in the private project. Keep the quote out of logs.

## Select the original

The Go reader receives the exact asset and a verified stream. It must derive the view from that version. It supplies interpretation such as page dimensions or a table with stable row IDs. The resolver does not search newer files or call a provider. The North Sound tests use the scanned clock page and fixture metadata for the reader inputs. PDF parsing and media decoding remain separate work.

| Kind | Coordinate system |
| --- | --- |
| Text | Zero-based UTF-8 bytes from the original text. Include the start and exclude the end. Reject a boundary inside a code point. |
| Page and image | Integer pixels from the top left of the original raster. A page is one-based. Page zero means an unpaged image inside Go. Select the full page with its full extent. Record dimensions and orientation so a new rendering cannot silently rotate the selection. |
| Audio and video | Milliseconds from the start of the recording. Include the start and exclude the end. Check the duration independently of the recording clock. |
| Row and cell | Stable row ID and optional column name. An empty column inside Go selects the row. The row snapshot orders columns by name, independently of display order. |
| Code | Full lowercase commit ID, repository-relative path and inclusive lines starting at one. A trailing newline does not create another line. |

## Change a target

Call `Preview` with the selected version, selector and reader. Inspect `Target()` before calling `Cite`. Keep the citation ID and revision together for a published result. Revision zero in a query selects the current working target.

`Resolve` returns the recorded target and a match. Exact means the asset and selected context still match. Missing bytes or a missing row give unavailable. A duplicate row ID or several possible copies of a displaced quote give ambiguous. Changed geometry, corrupt bytes and other mismatches give stale. A reader error is returned separately. Never treat a failed lookup as permission to substitute a candidate.

Preview a new target and explicitly call `Reattach` with the current revision. The source must be the same. A conflict requires another review. `UndoAttachment` appends the previous selection as a new revision. Both operations preserve history. `References` returns all revisions for a source, optionally filtered to one version, including targets still used by older publications.

Run `go test ./internal/app/research ./internal/adapters/storage -count=1`. Reopen a project after reattachment and remove the original file in a disposable copy. The old citation must report unavailable even when the replacement is readable.
