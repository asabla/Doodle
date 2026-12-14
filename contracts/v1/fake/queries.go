package fake

import (
	"encoding/json"
	"strconv"
)

func capabilities(data []byte) object {
	if !fields(data, "version", "operation") {
		return failure("invalidRequest")
	}

	operations := []string{"discover", "changes", "editNote", "cancel", "resolve"}

	return object{"version": 1, "kind": "capabilities", "operations": operations}
}

func resolve(data []byte) object {
	var req struct {
		Source   string          `json:"sourceVersionId"`
		Selector json.RawMessage `json:"selector"`
	}
	if !fields(data, "version", "operation", "projectId", "sourceVersionId", "selector") || json.Unmarshal(data, &req) != nil || !validID.MatchString(req.Source) {
		return failure("invalidRequest")
	}

	var passage struct {
		Kind  string `json:"kind"`
		Start int    `json:"startByte"`
		End   int    `json:"endByte"`
	}
	if !fields(req.Selector, "kind", "startByte", "endByte") || json.Unmarshal(req.Selector, &passage) != nil || passage.Kind != "text" {
		return failure("invalidSelector")
	}

	if passage.Start < 0 || passage.End <= passage.Start || int64(passage.End) > 9007199254740991 {
		return failure("invalidSelector")
	}

	// The fake has one known reference. Never substitute a similar passage.
	if req.Source != "log-v1" || passage.Start != 98 || passage.End != 118 {
		return failure("notFound")
	}

	ref := object{"projectId": "north", "id": "r1", "sourceVersionId": req.Source, "selector": passage}

	return object{"version": 1, "kind": "resolved", "reference": ref}
}

func (s *Service) record(target string, revision int) {
	seq := len(s.events) + 1
	s.events = append(s.events, object{
		"projectId": "north", "id": "e" + strconv.Itoa(seq), "sequence": seq,
		"targetId": target, "revision": revision, "actorId": "reviewer", "at": "2026-06-18T08:42:00Z",
	})
}

func (s *Service) changes(data []byte) object {
	var req struct {
		Cursor *string `json:"cursor"`
		Limit  int     `json:"limit"`
	}
	if !fields(data, "version", "operation", "projectId", "cursor", "limit") || json.Unmarshal(data, &req) != nil || req.Limit < 1 || req.Limit > 100 {
		return failure("invalidRequest")
	}

	start := 0

	if req.Cursor != nil {
		var found bool

		for i, event := range s.events {
			if event["id"] == *req.Cursor {
				start = i + 1
				found = true

				break
			}
		}

		if !found {
			return failure("cursorExpired")
		}
	}

	end := min(start+req.Limit, len(s.events))

	var next any
	if end < len(s.events) {
		next = s.events[end-1]["id"]
	}

	return object{"version": 1, "kind": "changes", "items": s.events[start:end], "next": next}
}
