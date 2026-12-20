# Compare project notes

Run `doodle serve --project DIR --records` and open the first printed URL. Select **Request note access**. In the terminal, run `doodle approve-records OWNER_FILE CODE` with the second printed path and the code from this tab. Choose **Check approval**. A normal project approval permits metadata only. See [browser grants](serve.md) and [record operations](records-api.md).

The reader starts with up to 100 active notes, ordered by ID. Choose **Load more notes** for the next page. The filter ignores case and searches only loaded text. The count above the list shows matches. The footer shows how many notes the tab holds and whether more exist. The reader stops at 2,000 notes. If it reports a limit, use the records API for the rest.

With the list focused, press Page Up or Page Down to move the selection by one screen of matching notes. Scrolling with the mouse leaves the selection in place. Neither action loads another page from the server.

## Keep a note in view

Select a note and choose **Pin for comparison**. The second pane moves to the next note when possible. Use the list to select another note. Each pane scrolls separately. Check the ID and revision above the text. A short first line before a line break serves as the heading. The reader displays source text literally.

Use **Refresh notes** to read the loaded pages again after a CLI change. Each pane keeps its reading position while the note and revision stay the same. A changed note opens at the top so you can check its revision. Refreshing can change the pinned revision or remove a note that is no longer in those pages. The pages do not form a snapshot. A pin keeps the note ID in view, without preserving the old revision. The reader is read-only. Closing the reader discards the layout, filter and tab credential.

| Focus | Action |
| --- | --- |
| Filter | Down Arrow moves to the list. |
| List | Up and Down select adjacent notes. Home and End select the first and last matches. Enter focuses the text. |
| Pinned pane divider | Drag or press Left and Right to resize the two panes. Home and End go to the limits. Enter restores equal widths. |
| List divider | Left and Right resize the list. Dragging the divider also works. |
| Reader | Select **Commands** or press Ctrl+K or Command+K. Type part of a command. Enter runs the first match. Tab moves through matches. Escape returns focus. |

The tab checks access every five seconds while active. Browser scheduling can delay this check. A failed read or access check clears both panes. Request a new code and approve the tab again. Close the tab to clear the display immediately. Use `doodle revoke OWNER_FILE` for server-side revocation.

The same divider works for pinned notes and original passages. It keeps the width ratio in this tab until you close the reader. Narrow windows stack the panes and hide the divider.

## Review the interaction

Open an empty project. Create two notes from the CLI, refresh, pin the first and filter for the second. Compare the displayed IDs and text with the original replies. Change the second note and refresh. Check the new revision. Repeat with a long title, a narrow window and light and dark themes. At high zoom, scroll the page between the list and the two readers. The controls use no motion.

Run `make web-browser` to exercise pagination, keyboard focus, comparison and lost access with simulated responses. Screen reader navigation and browser-specific shortcut conflicts still need manual review. Named workspaces, editing and restoring a layout are outside this reader.

## Browse originals without a search phrase

With [library access](serve.md#allow-a-tab-to-search-the-library), choose **Search project**, then **Browse sources**. The first page lists up to 20 original deliveries, newest first. Each row shows the display name, capture time, size and version. Two deliveries with the same name can be different sources.

Leave **File name contains** empty to list all names. Enter part of a name and press Enter to filter. Matching is literal and case-sensitive. Check **Earlier versions** and choose **Filter** to include older deliveries. If an import changes the list between pages, start again with **Filter**.

Select a row to read the verified text. An unsupported, empty or oversized file still appears in the list. Choose **Select passage** to find and mark the range to cite. Opening the original alone creates no selection. Pin the passage to keep it in view while paging through other files. **Search text** restores the previous phrase. Saved searches apply to text queries.

## Inspect an image region

Start the server with `--records --search --images` and request library access. In **Browse sources**, choose a supported PNG or JPEG. The reader shows the stored pixels without camera rotation. Check the version and [reader limits](image-reader.md) before comparing the picture with a camera view.

Choose **Fit** or a zoom level. Scroll the viewport to inspect a magnified image. Drag across the image in either direction to select a rectangle. Both endpoint pixels are included. For keyboard access, enter X, Y, width and height in original pixels. The first pixel is at (0, 0). Invalid bounds disable copying.

**Copy region** copies a reference. Use **Open reference** and **Show region** to check it against the full image. Reopening checks the original identity, pixel digest and bounds before replacing the current view. An image can sit beside a pinned passage. Text placement and saved passage comparisons do not accept regions.

## Search beside a note

Start `doodle serve --project DIR --records --search`. Add `--imports` if you also need to [import material](imports.md) from the CLI. Select **Request library access**, then use [library approval](serve.md#allow-a-tab-to-search-the-library) in the terminal. Choose **Check approval**. This gives the tab access to search results and complete supported original text.

1. Select a note and choose **Pin for comparison**. You can also search without a pin.
2. Select **Search project**, enter an exact case-sensitive phrase and press Enter. Choose a record type or include earlier versions if needed. The search covers the project independently of the loaded notes. The footer gives the indexed and excluded document counts. Expand the exclusions for up to 100 reasons.
3. Open an original. Its display name can appear on multiple deliveries. Check the capture time. Expand **Source details** above the text for the source ID, version ID and SHA-256 digest. The reader verifies the digest and first occurrence before it enables copying. Use **Previous** and **Next** in the original pane to move between non-overlapping matches. The result list shows the first excerpt.
4. Choose **Copy reference**. If the clipboard is unavailable, copy the selected JSON. Save the JSON privately and pass it to [doodle passage](search.md#reopen-a-passage). The display shows the first and last included bytes. The JSON end offset is exclusive.
5. Choose **Notes**. Opening search again preserves the current results and selected occurrence in this tab. Changing the query clears the selection. If the project changes between pages, start a new search.

From **Exact phrase**, press Down to return to the open result or the first match. Up, Down, Home and End move through the current page without changing the preview. Enter opens the focused result. Right opens the preview and moves focus into it. Escape returns from the preview to the open result, then to the phrase field. Tab skips the remaining results.

Source metadata, notes and questions show excerpts. Full passage inspection currently covers searchable UTF-8 originals only. Sessions do not save searches or citations. Closing the reader clears the view. Information copied to the clipboard stays outside Doodle.

Run `make library-browser` with the same Chrome or Chromium installation as `make web-browser`. The test starts the packaged server in a temporary project, imports the North Sound log and checks the second occurrence of “Holding position.” against the original bytes with the CLI. It also checks a changed response, an excluded file, stale pagination and revocation.

## Select more than the search phrase

Drag across text in the current original and choose **Use selected text** above the reader. This works across a highlighted match and across lines. The gold highlight shows the passage that **Copy reference** will use. Selecting text in a heading, in source details or in the pinned pane does not change it.

For keyboard selection, open a verified original and choose an occurrence. Choose **Select passage**. The read-only text starts with that occurrence selected. Drag over the text or use Shift with the arrow keys to select any complete passage, including line breaks. **Use selection** updates the highlight and byte range. **Cancel** or Escape keeps the prior selection.

For a log or a code file, enter a line number or an inclusive range such as `3-7` in **Line range**. Press Enter to preview it. Choose **Use selection** to accept it. Line numbers start at 1. Each LF ends a line and belongs to that line. This preserves CRLF and blank lines. A lone CR or a visual wrap does not start another source line. A final LF creates no extra line.

In **Select passage**, press Ctrl+F or Command+F to find other text in this original. Enter finds the next exact, case-sensitive match. Shift+Enter finds the previous one. The search wraps at either end. Adjust the highlighted range with Shift and the arrow keys. The project query and the current reference stay unchanged until you choose **Use selection**.

**Copy reference** and **Place passage** use the highlighted range in the original version. **Reset to match** returns to the current search occurrence. Moving to a different match also resets the range. The selection does not modify the source. Its byte offsets preserve the original line endings, including CRLF.

## Compare two original passages

Open an original, choose the exact passage and select **Pin passage**. The search field takes focus. Search for another source or select another occurrence in the current original. On a wide screen, the pinned text stays on the left. Each pane scrolls independently and shows its own version, capture details and byte range.

Use **Go to pinned passage** to return to its highlight. **Copy pinned reference** copies the left selection. **Copy reference** copies the current one. If the browser blocks copying, use the JSON field in that pane. The same actions are available from **Commands**.

**Notes** restores any pinned note. Return to search to resume the comparison. **Unpin passage** clears the pinned source. Closing the reader or losing access clears both panes.

## Reuse a project search

To keep criteria outside the session, open **Saved searches** and select **Save search** to download `doodle-search.json`. The file contains the project ID, exact phrase, material type and earlier versions setting in plain text. Keep it private. It contains no results, cursor or credentials. Closing the reader leaves the file on disk.

Choose **Open search** in the same project and select the unmodified file. This replaces the current query and clears the preview. Review the fields and press Enter in **Exact phrase** to search the current project from the first page. A file from another project leaves the current query and preview intact.

## Reopen a passage reference

Choose **Search project**, then **Open reference**. Paste the JSON from **Copy reference** or **Copy pinned reference**. Choose **Show passage**. Doodle checks the project, original version, digest and byte range before replacing the current passage. The search results and any pinned passage stay in place. Escape cancels the request. If verification fails, the current passage stays open.

The reader accepts one text or image region reference up to 4,096 characters long. Paste only the locator from a CLI passage reply. Keep the JSON private. Closing the dialog clears its text and leaves your clipboard alone.

## Reopen a comparison

With both selections visible, choose **Save comparison**. Keep the downloaded `doodle-comparison.json` file private. It contains project, source and version IDs, digests and byte ranges. It contains no source text, search terms or access token. Saving is explicit. Closing the reader leaves the downloaded file on disk.

Open the same project with library access, choose **Search project**, then **Open comparison**. Both commands also work from **Commands**. Select the unmodified file. Doodle checks both exact versions and byte ranges before replacing either selection. If either check fails, the current pair stays visible. Check the project and the availability of both originals. Starting a new search cancels a pending open.

The file holds two text selections. It cannot grant access, restore search history or replace a missing original. Verification checks the references against the project. It does not authenticate the person who made the file.

## Move between views

The project navigation shows the views available to this tab. Choose **Notes**, **Search project** or **Canvases** directly. The highlighted control marks the current view. Tab to a control and press Enter to use the keyboard.

During this session the reader keeps filters, pins and search selections. Returning to the same canvas checks its revision. An unchanged board retains its camera, selection and undo history. A newer revision loads the current board and starts a fresh undo history. Finish a drawing or cancel it with Escape before leaving. Resolve any pending save before switching views or closing the reader.
