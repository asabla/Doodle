package research

import (
	"strings"
	"unicode/utf8"
)

// Canvas order is back to front. Coordinates are absolute world units,
// independent of the current view and section membership.
type Canvas struct {
	Title string      `json:"title"`
	Items []Placement `json:"items"`
	Edges []Connector `json:"edges"`
}

// InkPoint uses ten-thousandths of a placement's width and height.
// Moving or resizing the box never rounds or rewrites the sampled path.
type InkPoint struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type Placement struct {
	ID      string       `json:"id"`
	Kind    string       `json:"kind"`
	X       int          `json:"x"`
	Y       int          `json:"y"`
	Width   int          `json:"width"`
	Height  int          `json:"height"`
	Parent  string       `json:"parent,omitempty"`
	Text    string       `json:"text,omitempty"`
	Note    string       `json:"noteId,omitempty"`
	Shape   string       `json:"shape,omitempty"`
	Points  []InkPoint   `json:"points,omitempty"`
	Locator *TextLocator `json:"locator,omitempty"`
}

type Connector struct {
	ID    string `json:"id"`
	From  string `json:"from"`
	To    string `json:"to"`
	Label string `json:"label,omitempty"`
}

type CanvasEdit struct {
	Project  string `json:"projectId"`
	ID       string `json:"id"`
	Key      string `json:"key"`
	Expected int64  `json:"expectedRevision"`
	Document Canvas `json:"document"`
}

type CanvasInfo struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision"`
	Title    string `json:"title"`
}

type CanvasRevision struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision"`
	Document Canvas `json:"document"`
}

func (e CanvasEdit) Valid() bool {
	return token(e.Project) && token(e.ID) && token(e.Key) && e.Expected >= 0 && e.Expected < maxPrecise && e.Document.Valid(e.Project)
}

func (b Canvas) Valid(project string) bool {
	if !token(project) || !validText(b.Title) || len(b.Title) > 256 || b.Items == nil || b.Edges == nil || len(b.Items) > 512 || len(b.Edges) > 1024 {
		return false
	}

	items := make(map[string]Placement, len(b.Items))
	for _, item := range b.Items {
		if _, ok := items[item.ID]; ok || !item.valid(project) {
			return false
		}

		items[item.ID] = item
	}

	for _, item := range b.Items {
		if !validParents(items, item.Parent) {
			return false
		}
	}

	return validEdges(items, b.Edges)
}

func (item Placement) valid(project string) bool {
	if !token(item.ID) || !item.geometry() {
		return false
	}

	if item.Kind == "stroke" || item.Kind == "shape" {
		return item.validDrawing()
	}

	return item.validContent(project)
}

func (item Placement) validContent(project string) bool {
	if item.Points != nil || item.Shape != "" {
		return false
	}

	switch item.Kind {
	case "text", "section":
		return item.Note == "" && item.Locator == nil && validText(item.Text) && len(item.Text) <= 4096
	case "note":
		return token(item.Note) && item.Text == "" && item.Locator == nil
	case "passage":
		return item.Note == "" && item.Text == "" && item.Locator != nil && item.Locator.Valid() && item.Locator.Project == project
	}

	return false
}

func (item Placement) validDrawing() bool {
	if item.Note != "" || item.Locator != nil || item.Text != "" {
		return false
	}

	if item.Kind == "shape" {
		return item.Points == nil && (item.Shape == "rectangle" || item.Shape == "ellipse" || item.Shape == "diamond")
	}

	if item.Shape != "" || len(item.Points) < 2 || len(item.Points) > 2048 {
		return false
	}

	return validPath(item.Points)
}

func validPath(points []InkPoint) bool {
	for i, p := range points {
		if p.X < 0 || p.X > 10000 || p.Y < 0 || p.Y > 10000 {
			return false
		}

		if i > 0 && points[i-1] == p {
			return false
		}
	}

	return true
}

func (item Placement) geometry() bool {
	return position(item.X) && position(item.Y) && extent(item.Width) && extent(item.Height)
}

func position(n int) bool { return n >= -1000000 && n <= 1000000 }
func extent(n int) bool   { return n >= 48 && n <= 32768 }

func validParents(items map[string]Placement, id string) bool {
	// A chain longer than the number of placements contains a cycle.
	for remaining := len(items); id != ""; remaining-- {
		p, ok := items[id]
		if !ok || p.Kind != "section" || remaining == 0 {
			return false
		}

		id = p.Parent
	}

	return true
}

func validEdges(items map[string]Placement, edges []Connector) bool {
	seen := make(map[string]bool, len(edges))
	for _, e := range edges {
		if !token(e.ID) || seen[e.ID] || items[e.ID].ID != "" || e.From == e.To || items[e.From].ID == "" || items[e.To].ID == "" {
			return false
		}

		if len(e.Label) > 256 || !utf8.ValidString(e.Label) || strings.ContainsRune(e.Label, 0) {
			return false
		}

		seen[e.ID] = true
	}

	return true
}
