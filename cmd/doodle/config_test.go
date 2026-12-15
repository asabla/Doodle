package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	home := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("HOME", home)
	t.Setenv("DOODLE_WORKERS", "3")

	dir, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}

	dir = filepath.Join(dir, "doodle")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}

	project := t.TempDir()
	args := []string{"config", "show", "--project", project, "--workers", "4"}

	var out bytes.Buffer
	if err := run(args, &out); err != nil {
		t.Fatal(err)
	}

	var first struct {
		Workers    int
		LocalFile  string
		Restricted bool
	}
	if err := json.Unmarshal(out.Bytes(), &first); err != nil || first.Workers != 4 || !first.Restricted {
		t.Fatal(out.String())
	}

	if err := os.WriteFile(filepath.Join(dir, first.LocalFile), []byte("version=1\ninputMiB=21"), 0o600); err != nil {
		t.Fatal(err)
	}

	out.Reset()

	if err := run(args, &out); err != nil || !strings.Contains(out.String(), `"inputMiB":21`) {
		t.Fatal(out.String(), err)
	}

	if err := run([]string{"config", "revoke", "--project", project}, &out); err != nil {
		t.Fatal(err)
	}

	out.Reset()

	if err := run(args, &out); err != nil || !strings.Contains(out.String(), `"restricted":true`) {
		t.Fatal(out.String(), err)
	}

	if err := run([]string{"config", "revoke", "--project", ""}, &out); err == nil {
		t.Fatal("empty project would reset user settings")
	}
}
