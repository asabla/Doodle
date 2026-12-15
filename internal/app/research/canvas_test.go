package research

import "testing"

func TestInvalidCanvas(t *testing.T) {
	for _, change := range []func(*Canvas){
		func(b *Canvas) { b.Items[0].Parent = "child" },
		func(b *Canvas) { b.Items[0].Parent = "gone" },
		func(b *Canvas) { b.Items[1].ID = "parent" },
		func(b *Canvas) { b.Items[0].Kind = "text" },
		func(b *Canvas) { b.Items[0].Width = -1 },
		func(b *Canvas) { b.Items[0].X = -1000001 },
		func(b *Canvas) { b.Items[0].Note = "someone" },
		func(b *Canvas) { b.Edges[0].From = "absent" },
		func(b *Canvas) { b.Edges[0].ID = "child" },
		func(b *Canvas) { b.Edges[0].To = "parent" },
	} {
		b := Canvas{Title: "Map", Items: []Placement{{ID: "parent", Kind: "section", Text: "log", Width: 300, Height: 200}, {ID: "child", Parent: "parent", Kind: "section", Text: "hour", Width: 120, Height: 100}}, Edges: []Connector{{ID: "edge", From: "parent", To: "child"}}}
		if !b.Valid("project") {
			t.Fatal("valid board rejected")
		}

		change(&b)

		if b.Valid("project") {
			t.Fatal("invalid board accepted", b)
		}
	}
}

func TestStrokeLimits(t *testing.T) {
	points := make([]InkPoint, 2049)
	for i := range points {
		points[i] = InkPoint{X: i, Y: 10000}
	}

	item := Placement{ID: "ink", Kind: "stroke", Width: 80, Height: 90, Points: points[:2048]}
	if !item.valid("north") {
		t.Fatal("maximum path rejected")
	}

	for _, bad := range [][]InkPoint{nil, points[:1], points, {{}, {X: -1}}, {{}, {Y: 10001}}, {{}, {}}} {
		item.Points = bad
		if item.valid("north") {
			t.Fatal("invalid path accepted", len(bad))
		}
	}

	item.Points = points[:2]

	item.Note = "attached"
	if item.valid("north") {
		t.Fatal("stroke accepted a note")
	}
}
