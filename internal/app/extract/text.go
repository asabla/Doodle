// Package extract validates complete text extractions before publication.
package extract

import (
	"context"
	"errors"
	"io"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	ParserVersion = "1"
	MaxInput      = 1 << 20
	maxLines      = 16384
	PlainText     = "text/plain"
	Builtin       = "doodle.utf8"
)

var (
	ErrUnsupported = errors.New("unsupported input")
	ErrUnavailable = errors.New("parser unavailable")
	ErrLimit       = errors.New("extraction limit exceeded")
	ErrIncomplete  = errors.New("invalid or incomplete extraction")
)

// Only compiled adapters receive verified bytes. A parser cannot choose
// a filename, a source version or the location of a derivative.
type Parser interface {
	Parse(context.Context, string) (Result, error)
}

type Span struct {
	Start int `json:"startByte"`
	End   int `json:"endByte"`
}

type Result struct {
	Text  string `json:"text"`
	Lines []Span `json:"lines"`
}

type Manifest struct {
	Version       int      `json:"version"`
	Parser        string   `json:"parser"`
	ParserVersion string   `json:"parserVersion"`
	MediaType     string   `json:"mediaType"`
	Bytes         int      `json:"bytes"`
	Complete      bool     `json:"complete"`
	Diagnostics   []string `json:"diagnostics"`
	Result
}

// Select refuses external tools. A project-supplied command or a filename
// extension is never a capability.
func Select(name string) (Parser, error) {
	if name != Builtin {
		return nil, ErrUnavailable
	}

	return plain{}, nil
}

func Run(ctx context.Context, src io.Reader, size int64, name string) (Manifest, error) {
	parser, err := Select(name)
	if err != nil {
		return Manifest{}, err
	}

	if err := ctx.Err(); err != nil {
		return Manifest{}, err
	}

	if size < 0 || size > MaxInput {
		return Manifest{}, ErrLimit
	}

	data, err := io.ReadAll(io.LimitReader(src, size+1))
	if err != nil {
		return Manifest{}, err
	}

	if int64(len(data)) != size {
		return Manifest{}, ErrIncomplete
	}

	text := string(data)
	if !isText(text) {
		return Manifest{}, ErrUnsupported
	}

	return parse(ctx, parser, text)
}

func isText(s string) bool {
	if !utf8.ValidString(s) || strings.HasPrefix(s, "%PDF-") {
		return false
	}

	for _, r := range s {
		if unicode.IsControl(r) && r != '\t' && r != '\n' && r != '\r' {
			return false
		}
	}

	return true
}

func parse(ctx context.Context, p Parser, text string) (Manifest, error) {
	result, err := p.Parse(ctx, text)
	if err != nil {
		return Manifest{}, err
	}

	if err := ctx.Err(); err != nil {
		return Manifest{}, err
	}

	if !valid(result, text) {
		return Manifest{}, ErrIncomplete
	}

	diagnostics := []string{}
	if text == "" {
		diagnostics = append(diagnostics, "emptyInput")
	}

	return Manifest{Version: 1, Parser: Builtin, ParserVersion: ParserVersion, MediaType: PlainText, Bytes: len(text), Complete: true, Diagnostics: diagnostics, Result: result}, nil
}

// Every byte belongs to exactly one line. Keep original CRLF bytes and
// avoid creating a zero-width reference after a trailing newline.
func valid(r Result, original string) bool {
	if r.Text != original || r.Lines == nil || len(r.Lines) > maxLines {
		return false
	}

	next := 0
	for _, span := range r.Lines {
		if span.Start != next || span.End <= next || span.End > len(original) {
			return false
		}

		line := original[next:span.End]
		if strings.ContainsRune(line[:len(line)-1], '\n') || span.End < len(original) && line[len(line)-1] != '\n' {
			return false
		}

		next = span.End
	}

	return next == len(original)
}

type plain struct{}

func (plain) Parse(ctx context.Context, text string) (Result, error) {
	result := Result{Text: text, Lines: []Span{}}
	for start := 0; start < len(text); {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}

		if len(result.Lines) == maxLines {
			return Result{}, ErrLimit
		}

		end := len(text)
		if i := strings.IndexByte(text[start:], '\n'); i >= 0 {
			end = start + i + 1
		}

		result.Lines = append(result.Lines, Span{start, end})
		start = end
	}

	return result, nil
}
