package extract

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestLines(t *testing.T) {
	for _, test := range []struct {
		text  string
		lines []Span
	}{
		{"", []Span{}}, {"\n\n", []Span{{0, 1}, {1, 2}}}, {"å\r\n日本\nx", []Span{{0, 4}, {4, 11}, {11, 12}}},
	} {
		got, err := Run(t.Context(), strings.NewReader(test.text), int64(len(test.text)), Builtin)
		if err != nil || !got.Complete || got.Text != test.text || !reflect.DeepEqual(got.Lines, test.lines) {
			t.Fatal(got, err)
		}
	}
}

func TestRefusals(t *testing.T) {
	for _, test := range []struct {
		input  string
		size   int64
		parser string
		want   error
	}{
		{"ok", 2, "external", ErrUnavailable},
		{"a\x00b", 3, Builtin, ErrUnsupported},
		{"\xff", 1, Builtin, ErrUnsupported},
		{"%PDF-1.0", 8, Builtin, ErrUnsupported},
		{"ok", 3, Builtin, ErrIncomplete},
		{"ok", 1, Builtin, ErrIncomplete},
		{"", MaxInput + 1, Builtin, ErrLimit},
		{strings.Repeat("\n", maxLines+1), maxLines + 1, Builtin, ErrLimit},
	} {
		got, err := Run(t.Context(), strings.NewReader(test.input), test.size, test.parser)
		if !errors.Is(err, test.want) || got.Complete || got.Text != "" {
			t.Fatalf("expected %v, got %v", test.want, err)
		}
	}
}

type interrupted struct {
	result Result
	err    error
}

func (p interrupted) Parse(context.Context, string) (Result, error) { return p.result, p.err }

func TestPartialOutput(t *testing.T) {
	for _, r := range []Result{
		{"a", []Span{{0, 1}}}, {"a\nb", []Span{{0, 2}}}, {"a\nb", []Span{{0, 2}, {1, 3}}}, {"a\nb", []Span{{0, 3}}}, {"a\nb", []Span{{-1, 4}}},
	} {
		got, err := parse(t.Context(), interrupted{result: r}, "a\nb")
		if !errors.Is(err, ErrIncomplete) || got.Complete {
			t.Fatal(got, err)
		}
	}

	got, err := parse(t.Context(), interrupted{Result{"a", []Span{{0, 1}}}, context.Canceled}, "a\nb")
	if !errors.Is(err, context.Canceled) || got.Complete || got.Text != "" {
		t.Fatal(got, err)
	}

	ctx, cancel := context.WithDeadline(t.Context(), time.Unix(1, 0))
	defer cancel()

	if _, err := Run(ctx, strings.NewReader("a"), 1, Builtin); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
}
