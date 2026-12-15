# Compare project notes

Run `doodle serve --project DIR --records` and open the first printed URL. Select **Request note access**. In the terminal, run `doodle approve-records OWNER_FILE CODE` with the second printed path and the code from this tab. Choose **Check approval**. A normal project approval permits metadata only. See [browser grants](serve.md) and [record operations](records-api.md).

The reader starts with up to 100 active notes, ordered by ID. Choose **Load more notes** for the next page. The filter ignores case and searches only loaded text. The count above the list shows matches. The footer shows how many notes the tab holds and whether more exist. The reader stops at 2,000 notes. If it reports a limit, use the records API for the rest.

## Keep a note in view

Select a note and choose **Pin for comparison**. The second pane moves to the next note when possible. Use the list to select another note. Each pane scrolls separately. Check the ID and revision above the text. A short first line before a line break serves as the heading. The reader displays source text literally.

Use **Refresh notes** to read the loaded pages again after a CLI change. This can change the pinned revision or remove a note that is no longer in those pages. The pages do not form a snapshot. A pin keeps the note ID in view, without preserving the old revision. The reader is read-only. Closing the reader discards the layout, filter and tab credential.

| Focus | Action |
| --- | --- |
| Filter | Down Arrow moves to the list. |
| List | Up and Down select adjacent notes. Home and End select the first and last matches. Enter focuses the text. |
| List divider | Left and Right resize the list. Dragging the divider also works. |
| Reader | Select **Commands** or press Ctrl+K or Command+K. Type part of a command. Enter runs the first match. Tab moves through matches. Escape returns focus. |

The tab checks access every five seconds while active. Browser scheduling can delay this check. A failed read or access check clears both panes. Request a new code and approve the tab again. Close the tab to clear the display immediately. Use `doodle revoke OWNER_FILE` for server-side revocation.

## Review the interaction

Open an empty project. Create two notes from the CLI, refresh, pin the first and filter for the second. Compare the displayed IDs and text with the original replies. Change the second note and refresh. Check the new revision. Repeat with a long title, a narrow window and light and dark themes. At high zoom, scroll the page between the list and the two readers. The controls use no motion.

Run `make web-browser` to exercise pagination, keyboard focus, comparison and lost access with simulated responses. Screen reader navigation and browser-specific shortcut conflicts still need manual review. Named workspaces, editing and restoring a layout are outside this reader.
