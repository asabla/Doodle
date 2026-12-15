package server

import (
	"context"

	"github.com/asabla/Doodle/internal/app/research"
)

// Bound the work under the access lock even when there are no matches.
// A board can hold 512 placements and a document can occupy 1 MiB.
const placementBoards = 8

func (c canvasCommand) placements(ctx context.Context, store Canvases) (reply, error) {
	boards, err := store.Canvases(ctx, c.Project, c.After)
	if err != nil {
		return canvasFailure(err)
	}

	next := ""

	if len(boards) > placementBoards {
		boards = boards[:placementBoards]
		next = boards[len(boards)-1].ID
	}

	matches := make([]reply, 0, len(boards))
	for _, info := range boards {
		// Use the revision from this page, even if a writer has since
		// changed the title or replaced a placement under the same ID.
		ref := research.Ref{Project: c.Project, ID: info.ID}

		board, err := store.Canvas(ctx, ref, info.Revision)
		if err != nil {
			return canvasFailure(err)
		}

		ids := c.matchingPlacements(board.Document)
		if len(ids) > 0 {
			matches = append(matches, reply{"id": info.ID, "title": board.Document.Title, "revision": board.Revision, "placementIds": ids})
		}
	}

	return reply{"version": 1, "kind": "placements", "projectId": c.Project, "items": matches, "next": next}, nil
}

func (c canvasCommand) matchingPlacements(board research.Canvas) []string {
	var ids []string

	for _, item := range board.Items {
		switch item.Kind {
		case "note":
			if c.NoteID != "" && c.NoteID == item.Note {
				ids = append(ids, item.ID)
			}
		case "passage":
			if c.Locator != nil && item.Locator != nil && *c.Locator == *item.Locator {
				ids = append(ids, item.ID)
			}
		}
	}

	return ids
}
