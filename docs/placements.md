# Find a note or exact passage across canvases

Use `doodle canvas OWNER_FILE < request.json` with `--canvases`. An approved canvas editor can use the same request at `POST /api/v1/canvas`. The lookup only reads board revisions. It does not open source files, read note bodies or require relationship access.

```json
{
  "version": 1,
  "operation": "placements",
  "projectId": "north",
  "noteId": "station",
  "after": ""
}
```

For a passage, replace `noteId` with `locator` and the complete [text locator](search.md#reopen-a-passage). The project, source, version, SHA-256 digest and half-open byte range must all match. Supply exactly one target. Only saved placements on the latest revision of each board count, including placements inside collapsed sections.

```json
{
  "version": 1,
  "kind": "placements",
  "projectId": "north",
  "items": [
    {
      "id": "timeline",
      "title": "Clock comparison",
      "revision": 4,
      "placementIds": ["left", "right"]
    }
  ],
  "next": ""
}
```

Each request examines up to eight boards in ID order. Each matching board lists all matching placements in drawing order. Pass `next` as `after` until `next` is empty, even when `items` is empty. A page is a snapshot of the boards examined. For a live project, repeat the lookup after edits and recheck the revision and target before navigating. No match means no placement was found. It does not prove that the target still exists.
