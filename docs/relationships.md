# Project relationships from a canvas

A line describes a diagram. A named relationship records a direction and a predicate between two different project records. Removing the line, editing its label or moving a placement leaves that relationship intact. There is no relationship removal command in this interface.

## Access

Start the owner service with `--canvases --records`. For browser use, also enable `--search` and leave `--headless` off. Use the private owner file for CLI requests. Never send the file or its contents to a tab.

A same-origin browser can request a code at `POST /api/link-session`. Run `doodle approve-links OWNER_FILE CODE` only for a trusted tab. This grants **all canvas editor access plus reading project backlinks and creating relationships from saved lines**. The tab can edit a board to connect any two supported records. It cannot change notes or import files. The grant replaces any previous tab, expires in ten minutes and supports revocation. An ordinary editor code only works with `approve-canvas`.

## Review a connection in the browser

1. Select **Include project access to create relationships and read backlinks** before you request canvas access. Use the separate approval command shown in the tab.
2. Select a line between notes or passages. If a section hides an endpoint, choose **Show endpoints** first.
3. Choose **Review relationship**. Check the direction and the record IDs. Enter a name such as “quotes”. The local label stays independent. Choose **Create relationship** or **Cancel**.
4. Select the destination and choose **Show backlinks**. For a passage this lists relationships to the whole source. **Remove line** removes only the drawing. Board undo and redo have no effect on a project relationship.

After a lost reply, choose **Retry relationship** in the open dialog to reuse the original request. If you have closed it, check the destination's backlinks before submitting again.

## Promote a saved line

Use `doodle canvas OWNER_FILE < request.json` or an approved bearer token with `POST /api/v1/canvas`. Supply a separate predicate of 1 to 256 UTF-8 bytes with visible text. Replace the example IDs with the IDs from the saved canvas.

```json
{
  "version": 1,
  "operation": "promote",
  "projectId": "north",
  "id": "timeline",
  "expectedRevision": 4,
  "edgeId": "line",
  "fromId": "note1",
  "toId": "source2",
  "predicate": "quotes",
  "key": "quote-1"
}
```

The board revision and direction must match the saved line. Use the note ID or the **whole source ID** from the passage locator. A relationship never selects a byte range. Text, shapes, strokes and sections have no project record. Archived endpoints cannot receive new links.

Success returns `kind` equal to `relationship` and a `relationship` object with `id`, `fromId`, `toId` and `predicate`. The board keeps its revision. After a lost reply repeat the exact request with the same key and caller type. Owner and browser requests use separate actors. A different payload under that key returns `keyReuse`. For `conflict`, reload the board and check the endpoints before making a new request.

## Read incoming relationships

```json
{
  "version": 1,
  "operation": "backlinks",
  "projectId": "north",
  "id": "source2",
  "after": ""
}
```

Here `id` identifies the target record. The reply contains `kind` equal to `backlinks`, the project and target IDs and up to 100 active relationships in `items`, ordered by relationship ID. Pass the last returned ID in `after` to continue. Stop when a page has fewer than 100 items.
