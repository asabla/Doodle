// Package fake implements one deterministic North Sound session for client tests.
// Each instance represents one authenticated actor in one project. Calls are serial.
package fake

import (
	"encoding/json"
	"regexp"
)

type object = map[string]any

type mutation struct {
	Version   int    `json:"version"`
	Operation string `json:"operation"`
	Project   string `json:"projectId"`
	ID        string `json:"id"`
	Key       string `json:"key"`
	Expected  int    `json:"expectedRevision"`
	Text      string `json:"text"`
}

type receiptKey struct {
	operation string
	key       string
}

type receipt struct {
	command mutation
	result  object
}

// Service starts with note n1 and queued job j1, both at revision one.
type Service struct {
	noteRevision int
	jobRevision  int
	receipts     map[receiptKey]receipt
	events       []object
}

func New() *Service {
	return &Service{noteRevision: 1, jobRevision: 1, receipts: make(map[receiptKey]receipt), events: []object{}}
}

func failure(code string) object {
	return object{"version": 1, "kind": "error", "code": code, "currentRevision": nil}
}

func conflict(current int) object {
	result := failure("conflict")
	result["currentRevision"] = current

	return result
}

// Call returns a new encoded response so a client cannot change a stored receipt.
func (s *Service) Call(data []byte) ([]byte, error) {
	return json.Marshal(s.dispatch(data))
}

func (s *Service) dispatch(data []byte) object {
	var header struct {
		Version   int    `json:"version"`
		Operation string `json:"operation"`
		Project   string `json:"projectId"`
	}
	if json.Unmarshal(data, &header) != nil || header.Version <= 0 || header.Operation == "" {
		return failure("invalidRequest")
	}

	if header.Version != 1 {
		return failure("unsupportedVersion")
	}

	if header.Operation == "discover" {
		return capabilities(data)
	}

	if header.Project == "" {
		return failure("invalidRequest")
	}

	if header.Project != "north" {
		return failure("notFound")
	}

	switch header.Operation {
	case "editNote", "cancel":
		return s.mutate(data)
	case "resolve":
		return resolve(data)
	case "changes":
		return s.changes(data)
	default:
		return failure("unsupportedOperation")
	}
}

// Match field names exactly. Go's default JSON decoder accepts case variations
// and silently maps both missing and null scalar fields to their zero values.
func fields(data []byte, names ...string) bool {
	var raw map[string]json.RawMessage
	if json.Unmarshal(data, &raw) != nil || len(raw) != len(names) {
		return false
	}

	for _, name := range names {
		value, ok := raw[name]
		if !ok || (string(value) == "null" && name != "cursor") {
			return false
		}
	}

	return true
}

var validID = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")

func (s *Service) mutate(data []byte) object {
	var cmd mutation
	if json.Unmarshal(data, &cmd) != nil || !validID.MatchString(cmd.Key) || !validID.MatchString(cmd.ID) || cmd.Expected < 1 || int64(cmd.Expected) > 9007199254740991 {
		return failure("invalidRequest")
	}

	names := []string{"version", "operation", "projectId", "id", "key", "expectedRevision"}
	if cmd.Operation == "editNote" {
		names = append(names, "text")

		if cmd.Text == "" {
			return failure("invalidRequest")
		}
	}

	if !fields(data, names...) {
		return failure("invalidRequest")
	}

	// Look up a retry before testing the revision advanced by its first delivery.
	key := receiptKey{operation: cmd.Operation, key: cmd.Key}
	if saved, ok := s.receipts[key]; ok {
		if saved.command != cmd {
			return failure("keyReuse")
		}

		return saved.result
	}

	result := s.apply(cmd)
	s.receipts[key] = receipt{command: cmd, result: result}

	return result
}

func (s *Service) apply(cmd mutation) object {
	switch {
	case cmd.Operation == "editNote" && cmd.ID == "n1":
		if cmd.Expected != s.noteRevision {
			return conflict(s.noteRevision)
		}

		s.noteRevision++
		s.record(cmd.ID, s.noteRevision)
		note := object{"projectId": "north", "id": "n1", "revision": s.noteRevision, "text": cmd.Text, "referenceIds": []string{"r1"}}

		return object{"version": 1, "kind": "saved", "note": note}
	case cmd.Operation == "cancel" && cmd.ID == "j1":
		if cmd.Expected != s.jobRevision {
			return conflict(s.jobRevision)
		}

		if s.jobRevision == 1 {
			s.jobRevision++
			s.record(cmd.ID, s.jobRevision)
		}

		job := object{"projectId": "north", "id": "j1", "revision": s.jobRevision, "status": "cancelled"}

		return object{"version": 1, "kind": "cancellation", "job": job}
	default:
		return failure("notFound")
	}
}
