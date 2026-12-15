package server

import "encoding/json"

func decodeCanvas(data []byte, project string) (canvasCommand, bool) {
	var c canvasCommand
	if !validUnicode(data) || json.Unmarshal(data, &c) != nil || c.Version != 1 || c.Project != project || !c.validAfter() {
		return c, false
	}

	return c, c.validFields(data)
}

func (c canvasCommand) validFields(data []byte) bool {
	f := names(data)

	switch c.Operation {
	case "placements":
		return c.validPlacementQuery(data, f)
	case "list":
		return f.exact("version", "operation", "projectId", "after")
	case "load":
		return f.exact("version", "operation", "projectId", "id", "revision") && identifier.MatchString(c.ID) && c.Revision >= 0 && c.Revision <= maxRevision
	case "save":
		return f.exact("version", "operation", "projectId", "id", "key", "expectedRevision", "document") && c.Valid() && canvasFields(data, c)
	}

	return c.validRelationshipFields(f)
}

func (c canvasCommand) validRelationshipFields(f fields) bool {
	switch c.Operation {
	case "promote":
		return f.exact("version", "operation", "projectId", "id", "key", "expectedRevision", "edgeId", "fromId", "toId", "predicate") && c.promotion("owner").Validate() == nil
	case "backlinks", "archivedBacklinks":
		return f.exact("version", "operation", "projectId", "id", "after") && identifier.MatchString(c.ID)
	case "archiveRelationship", "restoreRelationship":
		return f.exact("version", "operation", "projectId", "id", "key", "expectedRevision", "fromId", "toId") &&
			identifier.MatchString(c.From) && identifier.MatchString(c.To) && c.Expected < maxRevision && c.relationshipChange("owner").Validate() == nil
	}

	return false
}

func (c canvasCommand) validAfter() bool {
	return c.After == "" || identifier.MatchString(c.After)
}

// Decoding into structs alone would silently accept duplicate keys,
// aliases with the wrong case and omitted coordinates.
func canvasFields(data []byte, c canvasCommand) bool {
	var envelope struct {
		Document json.RawMessage `json:"document"`
	}
	if json.Unmarshal(data, &envelope) != nil || !names(envelope.Document).exact("title", "items", "edges") {
		return false
	}

	var doc struct {
		Items []json.RawMessage `json:"items"`
		Edges []json.RawMessage `json:"edges"`
	}
	if json.Unmarshal(envelope.Document, &doc) != nil {
		return false
	}

	for n, raw := range doc.Items {
		if !placementFields(raw, c.Document.Items[n].Kind, c.Project) {
			return false
		}
	}

	for _, raw := range doc.Edges {
		f := names(raw)
		delete(f, "label")

		if !f.exact("id", "from", "to") {
			return false
		}
	}

	return true
}

func placementFields(raw []byte, kind, project string) bool {
	f := names(raw)
	delete(f, "parent")

	field := "text"

	switch kind {
	case "shape":
		field = "shape"
	case "stroke":
		return f.exact("id", "kind", "x", "y", "width", "height", "points") && pointFields(raw)
	case "note":
		field = "noteId"
	case "passage":
		field = "locator"

		if !validNestedLocator(raw, project) {
			return false
		}
	}

	return f.exact("id", "kind", "x", "y", "width", "height", field)
}

func validNestedLocator(data []byte, project string) bool {
	var item struct {
		Locator json.RawMessage `json:"locator"`
	}
	if json.Unmarshal(data, &item) != nil {
		return false
	}

	_, ok := locator(item.Locator, project)

	return ok
}

func (c canvasCommand) validPlacementQuery(data []byte, f fields) bool {
	if f.exact("version", "operation", "projectId", "after", "noteId") {
		return identifier.MatchString(c.NoteID)
	}

	return f.exact("version", "operation", "projectId", "after", "locator") && validNestedLocator(data, c.Project)
}

func pointFields(raw []byte) bool {
	var item struct {
		Points []json.RawMessage `json:"points"`
	}
	if json.Unmarshal(raw, &item) != nil {
		return false
	}

	for _, point := range item.Points {
		if !names(point).exact("x", "y") {
			return false
		}
	}

	return true
}
