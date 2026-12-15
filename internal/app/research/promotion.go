package research

// CanvasLine binds the retry receipt to the exact diagram the user saw.
// Later changes to the diagram cannot edit the relationship.
type CanvasLine struct {
	Board, Edge string
	Revision    int64
}

func (c Command) validPromotion() bool {
	line := c.Origin

	return c.Operation == "create" && c.Kind == Relationship && c.From != c.To && len(c.Text) <= 256 &&
		token(line.Board) && token(line.Edge) && line.Revision > 0 && line.Revision <= maxPrecise
}

// MatchesLine checks the direction against the saved placements. A passage
// identifies its source record. A section never stands for its contents.
func (c Command) MatchesLine(board Canvas) bool {
	ids := make(map[string]string, len(board.Items))
	for _, item := range board.Items {
		switch item.Kind {
		case "note":
			ids[item.ID] = item.Note
		case "passage":
			ids[item.ID] = item.Locator.ID
		}
	}

	for _, line := range board.Edges {
		if line.ID == c.Origin.Edge {
			return ids[line.From] == c.From.ID && ids[line.To] == c.To.ID
		}
	}

	return false
}
