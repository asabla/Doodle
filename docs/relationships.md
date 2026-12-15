# Project relationships from a canvas

A line describes a diagram. A named relationship records a direction and a predicate between two different project records. Removing the line, editing its label or moving a placement leaves that relationship intact. Archiving a project relationship keeps the line on every board.

## Access

Start the owner service with `--canvases --records`. For browser use, also enable `--search` and leave `--headless` off. Use the private owner file for CLI requests. Never send the file or its contents to a tab.

A same-origin browser can request a code at `POST /api/link-session`. Run `doodle approve-links OWNER_FILE CODE` only for a trusted tab. This grants **all canvas editor access plus reading project backlinks and creating relationships from saved lines**. The tab can edit a board to connect any two supported records. It cannot change notes or import files. The grant replaces any previous tab, expires in ten minutes and supports revocation. An ordinary editor code only works with `approve-canvas`.

To archive or restore relationships, request a separate code at `POST /api/manage-links-session`. Only `doodle approve-manage-links OWNER_FILE CODE` can approve this request. It includes all `approve-links` access and allows the tab to read archived backlinks and archive or restore **any project relationship**, including relationships created elsewhere. This permission never applies to notes or sources.

## Review a connection in the browser

1. Select **Include project access to create relationships and read backlinks** before you request canvas access. Use the separate approval command shown in the tab.
2. Select a line between notes or passages. If a section hides an endpoint, choose **Show endpoints** first.
3. Choose **Review relationship**. Check the direction and the record IDs. Enter a name such as “quotes”. The local label stays independent. Choose **Create relationship** or **Cancel**.
4. Select the destination and choose **Show backlinks**. For a passage this lists relationships to the whole source. **Remove line** removes only the drawing. Board undo and redo have no effect on a project relationship.

After a lost reply, choose **Retry relationship** in the open dialog to reuse the original request. If you have closed it, check the destination's backlinks before submitting again.

## Remove a line or archive a relationship

Use **Remove line** on a selected line to change this board alone. To change a relationship across the project, enable both relationship options before requesting canvas access. Approve with `approve-manage-links`.

1. Select the destination note or a passage from the destination source. Choose **Show backlinks** for active relationships or **Show archived** for archived ones. Each page contains at most 100 results.
2. Choose **Archive** or **Restore** beside a name. Check the direction, record IDs and revision. **Cancel** returns to the list without making a change.
3. Confirm to change the project relationship. The list reloads. Switch lists to check the result. The board keeps its lines and revision.

If the reply is lost, retry from the open confirmation to reuse the request key. If someone else changed the relationship, refresh and check the new revision first.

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

Success returns `kind` equal to `relationship` and a `relationship` object with `id`, `fromId`, `toId`, `predicate`, `revision` and `archived`. The board keeps its revision. After a lost reply repeat the exact request with the same key and caller type. Owner and browser requests use separate actors. A different payload under that key returns `keyReuse`. For `conflict`, reload the board and check the endpoints before making a new request.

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

## Archive or restore a relationship

Use `archivedBacklinks` with the same fields as `backlinks` to list archived relationships. Each list has its own cursor. Both replies include an `archived` flag. Check the relationship name, ID, direction and revision before making a change.

```json
{
  "version": 1,
  "operation": "archiveRelationship",
  "projectId": "north",
  "id": "link3",
  "expectedRevision": 1,
  "fromId": "note1",
  "toId": "source2",
  "key": "archive-1"
}
```

Here `id` and `expectedRevision` identify the relationship and its revision. No board ID is required. To restore, use `restoreRelationship` with the archived revision and a new key. Both endpoints must be active. A successful reply has the same shape as a promotion reply. The ID stays the same and the revision increases by one.

Retry a lost reply with the same request and caller type. A retry can return the original result after a later change. Read the list again for the current state. On `conflict`, review the latest relationship before you try again.
