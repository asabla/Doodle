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

## Navigate to a placement

Select one shared note or passage and choose **Find placements**. Each row shows the canvas title, ID and revision. Use the menu to distinguish repeated placements on one board. **Next canvases** checks the next set of boards, even when the current page has no matches.

Choose **Show on canvas** to open the saved placement. Doodle checks the latest revision and reference before changing the view. If the destination changed, reload and repeat the lookup. A successful jump expands the containing sections, centres the placement and moves keyboard focus to it. It does not save a board revision. Jumps within the same board preserve undo history.
