package main

import (
	"bytes"
	"io"
	"strings"
	"testing"
)

func TestCommands(t *testing.T) {
	for command, want := range map[string]string{
		"help":      usage,
		"--help":    usage,
		"version":   "doodle " + version,
		"--version": "doodle " + version,
	} {
		t.Run(command, func(t *testing.T) {
			var out bytes.Buffer
			if err := run([]string{command}, &out); err != nil {
				t.Fatal(err)
			}

			if got := strings.TrimSpace(out.String()); got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
		})
	}
}

func TestInvalidArguments(t *testing.T) {
	cases := [][]string{
		{},
		{"start"},
		{"version", "extra"},
		{"serve", "--port", "-1"},
		{"serve", "--port", "65536"},
		{"serve", "--port", "NaN"},
		{"serve", "--host", "0.0.0.0"},
		{"serve", "extra"},
		{"serve", "--headless"},
		{"serve", "--project", ""},
		{"serve", "--create", "new"},
		{"serve", "--project", "path", "--create", ""},
		{"approve", "file"},
		{"revoke"},
		{"status"},
		{"licenses", "extra"},
	}
	for _, args := range cases {
		if err := run(args, io.Discard); err == nil {
			t.Errorf("expected error for %q", args)
		}
	}
}
