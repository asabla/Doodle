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

## Use a harness

Start `doodle serve --project DIR --canvases`. Add `--headless` for CLI access only. Use the private owner file path from the second line of output. Send one UTF-8 JSON object to `doodle canvas OWNER_FILE` on standard input or POST it to `/api/v1/canvas` over the owner connection.

Replace PROJECT with the ID from `doodle status OWNER_FILE`. Send each line separately.

```jsonl
{"version":1,"projectId":"PROJECT","operation":"save","id":"ship","expectedRevision":0,"key":"ship-1","document":{"title":"Ship time","items":[{"kind":"text","id":"clock","text":"Check the clock","x":-200,"y":50,"width":200,"height":120}],"edges":[]}}
{"version":1,"projectId":"PROJECT","operation":"list","after":""}
{"version":1,"projectId":"PROJECT","operation":"load","id":"ship","revision":0}
```

A save replaces the document in one revision. Include title, items and edges every time. Each item requires id, kind, x, y, width and height. Include text for text or section, noteId for note, or locator for passage. Parent is optional and uses the field parent. Each edge has id, from and to with an optional label. Unknown, duplicate and null fields fail. The request limit is 2 MiB. The stored document limit is 1 MiB.

A list returns up to 100 summaries with id, title and revision. Continue after the last ID until a page contains fewer than 100 summaries. Load and save return kind canvas, the ID, revision and complete document. For a protocol error the CLI prints a JSON error and exits 2. A conflict includes currentRevision. Reload and reconcile before saving with a new key. Use the original key on an uncertain retry. A connection or permission failure exits 1.

## Approve a canvas editor

A browser also requires `--records --search`. Use a new code from a same-origin POST to `/api/canvas-session`. Run `doodle approve-canvas OWNER_FILE CODE` only for an editor you trust. The code is exclusive to this command. Ordinary codes cannot be used to approve an editor. The grant includes library and record reads plus creation, reading and replacement of **all boards in this project**. It excludes note mutations, imports and index rebuilds. Browser calls use the same JSON endpoint with the approved tab's bearer header. A new approval or revocation invalidates the old tab.

Run `make smoke` to compare a CLI document with an approved browser edit, retry the same request, reject a stale revision and reopen headless. Run `make race PKG=./internal/server` to check revocation during request upload.

## Edit in the browser

1. Start `doodle serve --project DIR --canvases --records --search` for an existing project. Open the printed local URL and choose **Request canvas access**.
2. Run `doodle approve-canvas OWNER_FILE CODE` with the private file path printed by the server and the code from the tab. Choose **Check approval**. An ordinary reader approval cannot edit boards.
3. Choose **Canvases** to open or create a board. To bring material from the reader, choose **Place note** or **Place passage**, select a board and choose **Place here**. A note points to the shared record. A passage keeps the original version and byte range. **Reload** refreshes previews.
4. Drag a card or use the arrow keys to move it. Shift increases the step. Press Escape before releasing the pointer to cancel a drag. Use the side panel to set coordinates and size. To group items, add a section, select a card, choose its section and select **Apply**. Moving a section moves all members. Removing it keeps the members.
5. Select an item, choose **Connect**, select a second item and enter a label. Select the label to edit, reverse or remove that connection. Connections belong to the board. Removing a card keeps its project record.
6. Drag empty space to pan. Use the wheel to zoom around the pointer or choose **Fit** to see all items. Each board keeps its view in this tab during the session.

Each saved change creates a revision. **Undo** and **Redo** write new revisions. The editor keeps up to 40 edits while the board stays open. Reopening or reloading it clears this local history.

If the reply is lost, choose **Retry save** to repeat the original request once with its original key. If someone else saved first, use **Save as new canvas** to keep both versions or **Discard changes** to reload. Pending edits exist only in the current tab. Closing or refreshing the tab or losing access clears them.

Run `make library-browser` with the integration tools installed. The browser test uses a packaged server and checks project references, group movement, cancellation, undo, a competing CLI edit and a lost save reply.

## Select multiple items

Shift-click a card or section to toggle its selection. Shift-drag from empty space in either direction to select items fully inside the rectangle. Press Escape to cancel the gesture or clear a completed selection. With focus on the board, use Shift+Space to toggle an item and Control+A or Command+A to select all items.

Drag any selected item or press an arrow key to move the selection in one revision. A selected section moves its descendants exactly once even if they are selected too. **Bring to front** and **Send to back** reorder cards while keeping section slots and the relative order of selected cards. **Remove** deletes only selected placements and their incident lines. Undo restores the prior arrangement. With focus on the board, use Control+Z or Command+Z to undo and add Shift to redo.

## Draw and resize sections

Choose **Draw section**, drag a rectangle and check the number of direct members before naming it. Only fully enclosed top-level items join the new section. Existing groups keep their members. To create a frame without grouping anything, use **Add section**.

For keyboard access, select items and choose **Group in section**. It wraps selected siblings and their descendants, including nested sections. Items from different parents must first be assigned to the same parent in the side panel. Selecting a section highlights its members.

Drag the square at the lower right of a selected item to resize it, or use **Width**, **Height** and **Apply**. The top left stays fixed. Resizing across another item never changes membership. Escape cancels an active drag.

## Edit a local connection

Select a placement and drag the plus handle on its right edge to another item or section. A dashed outline marks the destination. Release over empty space or press Escape to cancel. You can also choose **Connect**, focus an item with Tab and press Enter to select each endpoint.

Select the line label and choose **Change start** or **Change end**. Select a different placement by pointer or keyboard. Both endpoints must be distinct. A replacement keeps the line ID, direction and label. **Reverse** exchanges the endpoints. Each edit can be undone.

Labels can narrow to fit between cards. Hover over the label or select it and read the details for the full text. Very short lines bend outside the two endpoints to leave room for their label. Routes follow the current geometry and can cross other items. These lines only describe the canvas. They do not create project relationships.

## Drawing placements

Format 8 adds two placement kinds. On the first writable open, Doodle creates a metadata backup and advances the project version. Migration 000008 checks the existing columns. It leaves board documents, digests and retry keys unchanged. Older builds refuse to open format 8, even for projects without drawings.

- A shape uses kind `shape` and field `shape` with value `rectangle`, `ellipse` or `diamond`.
- A stroke uses kind `stroke` and field `points` with 2 to 2,048 ordered objects. Each contains exactly `x` and `y`, integers from 0 to 10,000. Adjacent samples must differ. Coordinates are fractions of the placement width and height in ten-thousandths, measured from its top left. Moving or resizing changes only the box.
- Both kinds accept the usual ID, geometry and optional parent. They can be connector endpoints. A drawing contains no note, text or source reference. The existing document and request limits still apply.

For example, this placement draws a check mark inside a section.

```json
{"id":"tick","kind":"stroke","parent":"ship","x":-120,"y":32,"width":80,"height":60,"points":[{"x":0,"y":4500},{"x":3200,"y":10000},{"x":10000,"y":0}]}
```

## Draw on a board

Use **Draw…** to select Freehand, Rectangle, Ellipse or Diamond. Drag on the board and release to save one placement. The tool returns to selection after the gesture. Press Escape before releasing to cancel. A cancelled pointer also clears the preview.

With the keyboard, use the arrows to position the cursor. Hold Shift for larger steps. Press Space to start, move to the next position and press Enter to finish. For a freehand path, press Space at each intermediate point.

Select a stroke near its line. Use its size handle, section control or connectors as for other placements. Shapes have a minimum size of 48 units per side. Long strokes are sampled less densely to keep the endpoints and stay within the point limit. Undo removes the whole gesture.

## Collapse a section

Select a section and choose **Collapse**. The frame shows how many placements it hides. Choose **Expand** to see its members again. Inner sections keep their own state. The view stays in this editor session when you switch boards or choose **Reload**. Closing the tab or ending access clears it. Folding and expanding never write a board revision.

Internal lines disappear while their endpoints are hidden. Lines that cross a collapsed boundary end at the visible section and have a dashed label. Select the label and choose **Show endpoints** to expand the relevant sections and inspect the actual placements before editing the line. The stored endpoints never change when you collapse, expand or move a section.

Selection boxes and Select All operate on visible items. A move still translates every descendant once. Removing a collapsed frame keeps its members and removes only lines attached to that frame. Expand a section before resizing it or assigning a new member to it.

## Remember a view

Select **Remember view** to keep the centre and zoom for this board after a reload. Clear the checkbox to delete the saved view. This is off by default. It does not save selections or collapsed sections and never creates a board revision.

The browser stores three numbers under a hash of the project and board IDs. The hash does not encrypt the data. Other tabs and future servers at the same origin can read it. Use the same browser profile, host and port to restore it. A new approval is still required. Clearing site data removes all saved views for that origin.

## Read beside a canvas

Select a note or passage and choose **Open beside**. The reading pane stays open as you work on the board. Choose **Close material** to return to the inspector. On narrow windows, the pane can occupy the inspector area.

Opening a note reads its current revision. The pane shows that revision until you open it again. A passage opens the saved source version with the original byte range highlighted. The reader checks the version, SHA-256 digest and UTF-8 byte offsets before displaying the text. An unavailable or changed original shows an error. It never substitutes a matching phrase from another location.

Switching or reloading boards, removing the open placement or leaving the editor clears the pane. Reading does not change board history.

## Place a comparison

With canvas access, pin a passage and select a different passage in the search reader. The second selection can be another occurrence in the same version. **Place comparison** opens the canvas editor. Choose a canvas, then **Place both here**. Give the section a title or a question. Cancel leaves the canvas unchanged.

One save places the pinned passage on the left and the current passage on the right. The section and both references use three placements. If there is no space nearby, pan to an empty area. Undo removes all three together. The title belongs to the canvas. No shared question or relationship is created. Select either passage and use **Open beside** to inspect its original.

## Use the full canvas

The details pane opens with the first selection and leaves the full width available on an empty canvas. Use **Details** to keep the pane open or closed on this board. Changing boards resets this choice. At intermediate widths close the source reader to show placement details again. A failed save always shows the recovery controls, even if you hid the pane.
