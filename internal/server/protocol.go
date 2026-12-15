package server

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strconv"
	"unicode/utf8"
)

const maxRevision = 1<<53 - 1

var identifier = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")

type command struct {
	Version   int     `json:"version"`
	Operation string  `json:"operation"`
	Project   string  `json:"projectId"`
	ID        string  `json:"id"`
	Key       string  `json:"key"`
	Expected  int64   `json:"expectedRevision"`
	Text      string  `json:"text"`
	Cursor    *string `json:"cursor"`
	Limit     int     `json:"limit"`
}

type fields map[string]bool

func (f fields) exact(keys ...string) bool {
	if len(f) != len(keys) {
		return false
	}

	for _, key := range keys {
		if !f[key] {
			return false
		}
	}

	return true
}

// Struct decoding alone accepts duplicate keys, aliases with the wrong
// case and null for required scalars. Check the original names first.
func names(data []byte) fields {
	dec := json.NewDecoder(bytes.NewReader(data))
	if first, err := dec.Token(); err != nil || first != json.Delim('{') {
		return nil
	}

	f := fields{}

	for dec.More() {
		key, err := dec.Token()

		name, ok := key.(string)
		if err != nil || !ok || f[name] {
			return nil
		}

		var value json.RawMessage
		if dec.Decode(&value) != nil || string(value) == "null" && name != "cursor" {
			return nil
		}

		f[name] = true
	}

	return f
}

func decode(data []byte) (command, string) {
	var c command

	f := names(data)
	if !f["version"] || !f["operation"] || !validUnicode(data) || json.Unmarshal(data, &c) != nil || c.Version < 1 || c.Operation == "" {
		return c, "invalidRequest"
	}

	if c.Version != 1 {
		return c, "unsupportedVersion"
	}

	if c.Operation == "discover" && f.exact("version", "operation") {
		return c, ""
	}

	if !identifier.MatchString(c.Project) {
		return c, "invalidRequest"
	}

	if c.Operation == "changes" || c.Operation == "listNotes" {
		return c, c.pageFields(f)
	}

	return c, c.noteFields(f)
}

func (c command) pageFields(f fields) string {
	if f.exact("version", "operation", "projectId", "cursor", "limit") {
		if c.Limit < 1 || c.Limit > 100 || c.Cursor != nil && *c.Cursor == "" {
			return "invalidRequest"
		}

		return ""
	}

	return "invalidRequest"
}

func (c command) noteFields(f fields) string {
	switch c.Operation {
	case "readNote":
		if f.exact("version", "operation", "projectId", "id") && identifier.MatchString(c.ID) {
			return ""
		}
	case "createNote":
		if f.exact("version", "operation", "projectId", "key", "text") && identifier.MatchString(c.Key) {
			return ""
		}
	case "editNote":
		if f.exact("version", "operation", "projectId", "id", "key", "expectedRevision", "text") && identifier.MatchString(c.ID) && identifier.MatchString(c.Key) && c.Expected > 0 && c.Expected <= maxRevision {
			return ""
		}
	case "discover":
		return "invalidRequest"
	default:
		return "unsupportedOperation"
	}

	return "invalidRequest"
}

// encoding/json replaces an unmatched escaped surrogate with U+FFFD.
// Reject it instead of saving different research text under the same key.
func validUnicode(data []byte) bool {
	if !utf8.Valid(data) {
		return false
	}

	high := false

	for i := 0; i < len(data); i++ {
		if data[i] != '\\' {
			if high {
				return false
			}

			continue
		}

		i++
		if i >= len(data) || data[i] != 'u' {
			if high {
				return false
			}

			continue
		}

		if i+4 >= len(data) {
			return false
		}

		n, err := strconv.ParseUint(string(data[i+1:i+5]), 16, 16)
		if err != nil || high != (n >= 0xdc00 && n <= 0xdfff) {
			return false
		}

		high = n >= 0xd800 && n <= 0xdbff
		i += 4
	}

	return !high
}
