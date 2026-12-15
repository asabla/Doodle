# North Sound desktop walkthrough

Open [index.html](index.html) from a checkout in a desktop browser. Keep the relative path to [the fixture directory](../../testdata/north-sound/inputs). No server or build is required. This is a disposable interaction study for [#5](https://github.com/asabla/Doodle/issues/5). It uses the fixture media and a fixed copy of the relevant records. It never writes to the project. Refresh to reset.

**Review task** — Start on the map. Find the original passage for the engine start and the station reading it might explain. Determine whether the times match. Remove the passage from the map, then reopen the log. Try this before reading the walkthrough.

## Desktop layouts

The explorer lists sources and saved filters. The middle pane contains open views. The reader on the right follows a selection without replacing the work. Compare the source clock and the station clock side by side. Keep the project, view and selected locator in sight.

| Viewport | Explorer | Work area | Reader |
| --- | ---: | ---: | ---: |
| 1280 × 800 | 210 px | 712 px | 358 px |
| 1920 × 1080 | 280 px | 1102 px | 538 px |
| 880 × 700 | 200 px | 680 px | Shares the work area. Back to work restores focus. |

![A passage on the map and its original log line at 1280 pixels](map-1280.png)

![A corrected timestamp beside the unmodified log at 1920 pixels](comparison-1920.png)

## Three ways through the same material

1. **Reporter, starting on the map.** Select the vessel card. The reader highlights line 3 in version 1. Compare the two occurrences of “Holding position.” Only line 2 identifies Åsa. Line 4 has no timestamp or attribution. Select line 3 again and choose **Compare accounts**. The station table and ship entry remain visible together. Return to the map, move the card and use **Connect** to draw a line to the calculation. The line belongs to this map. Use **Remove from map**, open the log from Sources and undo the removal. The original survives.
2. **Researcher, starting at Clock comparison.** Try corrections of 0, −120 and +120 seconds. Check the scan before deciding which to use. Only +120 maps 08:40 ship time to 08:42 UTC. H07-03 reads 97 dB and H03-03 reads 62 dB. The station data never change. The overlap leaves the cause open.
3. **Maintainer, starting at Questions.** Find Q-512 and open the recording. Use **Open comparison**, then **Trace calculation**. Read line 2 of timing.py in 2bad2f9. Choose **Before rename** and compare line 2 of align.py in bb13441. The same offset appears in both. Return to Questions and use **Back to work** to focus the selected row. The filter remains. Place the interval on the map and open it again.

## Walkthrough findings

These are observations from a scripted Chromium walkthrough and visual inspection. No participants were recruited. Whether a first-time user can find the original without prompting still needs a usability session.

| Problem observed or tested | Decision and repeat check |
| --- | --- |
| A shared reader lost the log when the calculation opened. | Store the reader target and scroll position per open view. Switch from the map at 110% zoom to the code and back. The log selection, camera and zoom return. |
| Enter in command search also activated the control that regained focus. | Consume Enter before closing the dialog. Use Ctrl+K or Cmd+K, type “Incident map” and press Enter from the code reader. Only the map should open. Escape cancels. |
| Hundreds of row buttons put the reader hundreds of Tab presses away. | Give the queue one Tab stop. Use Up, Down, Home and End inside it. Filter to audio, scroll, switch views and return. The filter and scroll position remain. All 512 prompts matched the default generated corpus. |
| A long calibration title exceeded the explorer width. | Truncate the explorer row only. Search for “cross-check” and verify the full title in the reader. |
| Removing a placement can look like deleting a source. | Name the scope on the button. Confirm the source remains in the footer. Undo restores the card and its connectors. No source deletion action exists here. |
| The source may disappear independently. | Choose **Simulate missing log**. Keep the version and line visible, disable placement and allow restoration. Never substitute another passage. |
| Two readers become too narrow. | At 880 px, open the scan and return with **Back to work**. The calculation stays intact. The wide layout shows both. |

Drag a card or use its arrow keys. Select one card, choose **Connect**, then activate another. Zoom and scroll are independent of card positions. The editor in [#29](https://github.com/asabla/Doodle/issues/29) will handle a larger canvas and general undo.

## First use and scope

With no project, offer **Open project**, **Create project** and a separate **Explore sample** action. A new empty project should offer import and a blank canvas. Never populate a real project with sample data. This study starts inside the sample. It does not implement project creation, persistent layout, imports or source editing. The three views are fixed. [#25](https://github.com/asabla/Doodle/issues/25) covers opening, splitting and restoring arbitrary views after restart. A browser may restrict local caption tracks, so the video reader also prints the cue.

For a live comparison using project data, follow the [note reader guide](../note-reader.md).
