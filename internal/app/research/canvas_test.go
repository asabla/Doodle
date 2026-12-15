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
