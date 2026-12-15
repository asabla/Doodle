# Extract text from an original

Call `Project.ExtractText(ctx, original.Version, at)` after [acquisition](source-files.md). It accepts a project-scoped original version. The storage adapter verifies the recorded size and digest before the parser reads the content. The parser receives bytes only. No path, URL, command or project handle enters the parser.

The built-in `doodle.utf8` parser treats valid UTF-8 as literal text. It rejects PDF headers, invalid encodings and control characters except tab, carriage return and line feed. A file extension never selects the parser. This test permits markup and code as text. Never execute or render them as active content. Binary and structured formats need separate readers.

The input limit is 1 MiB and the line limit is 16,384. Context cancellation stops parsing. A caller that reads an arbitrary stream must also arrange to interrupt blocked reads. Doodle runs no external tools on any platform. Unknown parser names return `ErrUnavailable`. An external adapter must wait for process isolation, time and resource limits, a private staging area and network denial.

## Read the result

A successful attempt creates a new immutable JSON derivative. The asset records the input version, parser, version and options. Manifest version 1 includes media type, original byte count, text, lines, diagnostics and a completeness flag. Empty input has no lines and reports `emptyInput`. Offsets use the original UTF-8 bytes. Each range starts at zero or the prior end and excludes its own end. A line includes its LF and any preceding CR. No newline, BOM or Unicode normalization occurs.

A malformed or interrupted result cannot publish a partial manifest. For parser failures the storage adapter records a failed attempt with no bytes. Cancellation can leave no attempt. A retry creates a separate version even when the content is identical. Cite the original version with the returned offsets.

Run `make -j3 check-go PKG='./internal/app/extract ./internal/adapters/storage'`. The tests include mixed line endings, incomplete spans, an interrupted parser, unavailable workers, input limits and a North Sound log reopened from disk.
