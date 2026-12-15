package server

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

func TestPlacementPagesSkipRemovedCards(t *testing.T) {
	a := testAPI(t)

	boards, ok := a.project.Records.(Canvases)
	if !ok {
		t.Fatal("missing canvas storage")
	}

	project := a.project.ID

	note, err := a.project.Records.Mutate(t.Context(), research.Command{
		Actor: "owner", Operation: "create", Kind: research.Note, Key: "first", Target: research.Ref{Project: project}, Text: "Station",
	}, time.Unix(1, 0))
	if err != nil {
		t.Fatal(err)
	}

	cards := []research.Placement{
		{ID: "left", Kind: "note", Note: note.Ref.ID, Width: 100, Height: 90},
		{ID: "right", Kind: "note", Note: note.Ref.ID, Width: 100, Height: 90},
	}

	for i := 0; i <= placementBoards; i++ {
		id := fmt.Sprintf("board-%03d", i)

		edit := research.CanvasEdit{Project: project, Key: id, ID: id, Document: research.Canvas{Title: "Clock", Items: cards, Edges: []research.Connector{}}}
		if _, err := boards.SaveCanvas(t.Context(), edit); err != nil {
			t.Fatal(err)
		}

		if i < placementBoards {
			edit.Document.Items = []research.Placement{}
			edit.Key += "-cleared"

			edit.Expected = 1
			if _, err := boards.SaveCanvas(t.Context(), edit); err != nil {
				t.Fatal(err)
			}
		}
	}

	c := canvasCommand{NoteID: note.Ref.ID, CanvasEdit: research.CanvasEdit{Project: project}}

	page, err := c.placements(t.Context(), boards)
	if err != nil || !reflect.DeepEqual(page["items"], []reply{}) || page["next"] != "board-007" {
		t.Fatal(page, err)
	}

	c.After = "board-007"
	page, err = c.placements(t.Context(), boards)

	want := []reply{{"id": "board-008", "title": "Clock", "revision": int64(1), "placementIds": []string{"left", "right"}}}
	if err != nil || !reflect.DeepEqual(page["items"], want) || page["next"] != "" {
		t.Fatal(page, err)
	}
}

func TestPlacementLocatorIdentity(t *testing.T) {
	const request = `{"version":1,"operation":"placements","projectId":"north","after":"","locator":{"version":1,"projectId":"north","id":"source","versionId":"log","startByte":4,"endByte":7,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}`

	c, ok := decodeCanvas([]byte(request), "north")
	if !ok {
		t.Fatal("valid query rejected")
	}

	for _, field := range []string{`"startByte":0,"startByte":4`, `"startByte":null`, `"StartByte":4`, `"startByte":8`, `"startByte":4,"unknown":0`} {
		if _, ok := decodeCanvas([]byte(strings.Replace(request, `"startByte":4`, field, 1)), "north"); ok {
			t.Fatal(field)
		}
	}

	if _, ok := decodeCanvas([]byte(strings.Replace(request, `"id":"source"`, `"id":"source","projectId":"other"`, 1)), "north"); ok {
		t.Fatal("duplicate project accepted")
	}

	if _, ok := decodeCanvas([]byte(strings.Replace(request, `"north","id"`, `"other","id"`, 1)), "north"); ok {
		t.Fatal("foreign locator accepted")
	}

	board := research.Canvas{}

	for _, id := range []string{"match", "other-version", "other-range", "other-source", "other-digest"} {
		locator := *c.Locator

		switch id {
		case "other-version":
			locator.Original = "copy"
		case "other-range":
			locator.Start, locator.End = 0, 3
		case "other-source":
			locator.ID = "another"
		case "other-digest":
			locator.Digest = strings.Repeat("b", 64)
		}

		board.Items = append(board.Items, research.Placement{ID: id, Kind: "passage", Locator: &locator})
	}

	if got := c.matchingPlacements(board); !reflect.DeepEqual(got, []string{"match"}) {
		t.Fatal(got)
	}
}
