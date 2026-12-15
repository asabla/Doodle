// Package research defines the shared records behind project views.
// A Ref can appear in many views. Only a copy gets another identity.
package research

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrInvalid  = errors.New("invalid research operation")
	ErrMissing  = errors.New("record not found in this project")
	ErrArchived = errors.New("record is archived")
	ErrKeyReuse = errors.New("idempotency key already used for a different request")
)

type Conflict struct{ Current int64 }

func (Conflict) Error() string { return "record revision changed" }

type Ref struct{ Project, ID string }

type Kind string

const (
	Note         Kind = "note"
	Source       Kind = "source"
	Question     Kind = "question"
	Tag          Kind = "tag"
	Collection   Kind = "collection"
	Relationship Kind = "relationship"
	Annotation   Kind = "annotation"
)

type Record struct {
	Ref      Ref
	Kind     Kind
	Text     string
	From, To Ref
	Revision int64
	Archived bool
	Progress Progress `json:",omitzero"`
}

type Change struct {
	Sequence         int64
	Actor, Operation string
	At               time.Time
	Record           Record
}

// Create supplies a project without an object ID. Copy supplies the original
// and its revision. Edits cannot move the endpoints of an existing assertion.
type Command struct {
	Actor, Key, Operation string
	Target                Ref
	Expected              int64
	Kind                  Kind
	Text                  string
	From, To              Ref
	Decision              Progress   `json:",omitzero"`
	Origin                CanvasLine `json:",omitzero"`
}

func (c Command) Validate() error {
	if !token(c.Actor) || !token(c.Key) || !token(c.Target.Project) {
		return ErrInvalid
	}

	if c.Operation != "review" && c.Decision != (Progress{}) {
		return ErrInvalid
	}

	if c.Origin != (CanvasLine{}) && !c.validPromotion() {
		return ErrInvalid
	}

	if c.Operation == "create" {
		if c.Target.ID != "" || c.Expected != 0 || !validText(c.Text) {
			return ErrInvalid
		}

		return c.checkEndpoints()
	}

	return c.validateExisting()
}

func (c Command) validateExisting() error {
	if !token(c.Target.ID) || c.Expected < 1 || c.Kind != "" || c.From != (Ref{}) || c.To != (Ref{}) {
		return ErrInvalid
	}

	switch c.Operation {
	case "edit":
		if validText(c.Text) {
			return nil
		}
	case "review":
		if c.Text == "" && c.Decision.valid() {
			return nil
		}
	case "copy", "archive", "restore":
		if c.Text == "" {
			return nil
		}
	}

	return ErrInvalid
}

func (c Command) checkEndpoints() error {
	switch c.Kind {
	case Note, Source, Question, Tag, Collection:
		if c.From == (Ref{}) && c.To == (Ref{}) {
			return nil
		}
	case Relationship:
		if c.local(c.From) && c.local(c.To) {
			return nil
		}
	case Annotation:
		if c.From == (Ref{}) && c.local(c.To) {
			return nil
		}
	}

	return ErrInvalid
}

func (c Command) local(r Ref) bool {
	return r.Project == c.Target.Project && token(r.ID)
}

func token(s string) bool {
	if len(s) < 1 || len(s) > 96 {
		return false
	}

	for i, ch := range s {
		if ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' {
			continue
		}

		if i == 0 || !strings.ContainsRune("._-", ch) {
			return false
		}
	}

	return true
}

func validText(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.ValidString(s) && !strings.ContainsRune(s, 0)
}

// Next computes the candidate snapshot. The transaction verifies referenced
// records and saves this snapshot together with its receipt.
func (c Command) Next(current Record, newID string) (Record, error) {
	if err := c.Validate(); err != nil {
		return Record{}, err
	}

	if c.Operation == "create" {
		created := Record{Ref: Ref{Project: c.Target.Project, ID: newID}, Kind: c.Kind, Text: c.Text, From: c.From, To: c.To, Revision: 1}
		created.startQuestion()

		return created, nil
	}

	if current.Ref != c.Target {
		return Record{}, ErrMissing
	}

	if current.Revision != c.Expected {
		return Record{}, Conflict{Current: current.Revision}
	}

	if current.Archived && c.Operation != "restore" {
		return Record{}, ErrArchived
	}

	return c.apply(current, newID)
}

func (c Command) apply(current Record, newID string) (Record, error) {
	switch c.Operation {
	case "review":
		if current.Kind != Question || !current.Progress.allows(c.Decision.State) {
			return Record{}, ErrInvalid
		}

		current.Progress = c.Decision
	case "copy":
		current.startQuestion()
		current.Ref.ID = newID
		current.Revision = 1

		return current, nil
	case "archive":
		current.Archived = true
	case "restore":
		if !current.Archived {
			return Record{}, ErrInvalid
		}

		current.Archived = false
	case "edit":
		if current.Kind == Question && current.Progress.State == "resolved" {
			return Record{}, ErrInvalid
		}

		current.Text = c.Text
	}

	current.Revision++

	return current, nil
}
