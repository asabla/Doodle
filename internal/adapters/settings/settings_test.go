package settings_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/asabla/Doodle/internal/adapters/settings"
)

func install(t *testing.T, env map[string]string) settings.Installation {
	t.Helper()
	return settings.Installation{Dir: t.TempDir(), Lookup: func(key string) (string, bool) { v, ok := env[key]; return v, ok }}
}

func write(t *testing.T, dir, name, data string) {
	t.Helper()

	if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
}

func resolve(t *testing.T, i settings.Installation, o settings.Options) settings.Effective {
	t.Helper()

	c, err := i.Resolve(o)
	if err != nil {
		t.Fatal(err)
	}

	return c
}

func TestLayers(t *testing.T) {
	env := map[string]string{}
	i := install(t, env)
	opts := settings.Options{Project: t.TempDir()}
	write(t, i.Dir, "preferences.conf", "version=1\nworkers=3\noffline=false")

	c := resolve(t, i, opts)
	if !c.Offline || !c.Restricted || c.Workers != 3 {
		t.Fatal(c)
	}

	write(t, i.Dir, c.LocalFile, "version=1\nworkers=4\ninputMiB=12")

	c = resolve(t, i, opts)
	if c.Restricted || c.Workers != 4 || c.Origins["workers"] != "project" {
		t.Fatal(c)
	}

	env["DOODLE_WORKERS"] = "5"

	if got := resolve(t, i, opts); got.Workers != 5 || got.Origins["workers"] != "environment" {
		t.Fatal(got)
	}

	opts.Overrides = map[string]string{"workers": "6"}

	c = resolve(t, i, opts)
	if c.Workers != 6 || c.Origins["workers"] != "command" || c.InputMiB != 12 {
		t.Fatal(c)
	}
}

func TestRevocation(t *testing.T) {
	i := install(t, nil)
	opts := settings.Options{Project: t.TempDir()}
	write(t, i.Dir, "preferences.conf", "version=1\nworkers=3\noffline=false")
	write(t, i.Dir, resolve(t, i, opts).LocalFile, "version=1\ninputMiB=12")

	opts.Restricted = true
	if got := resolve(t, i, opts); !got.Restricted || !got.Offline || got.InputMiB != 64 {
		t.Fatal(got)
	}

	if err := i.Reset(opts.Project); err != nil {
		t.Fatal(err)
	}

	opts.Restricted = false
	if got := resolve(t, i, opts); !got.Restricted || got.InputMiB != 64 {
		t.Fatal(got)
	}

	if err := i.Reset(""); err != nil {
		t.Fatal(err)
	}

	if got := resolve(t, i, settings.Options{}); got.Workers != 2 || !got.Offline {
		t.Fatal(got)
	}
}

func TestCopyCannotConfigureInstallation(t *testing.T) {
	i := install(t, map[string]string{"DOODLE_OFFLINE": "false", "UNRELATED": "marker-private"})
	original := resolve(t, i, settings.Options{Project: t.TempDir()})
	write(t, i.Dir, original.LocalFile, "version=1\nworkers=10")
	copied := t.TempDir()
	write(t, copied, "preferences.conf", "version=1\nprovider=marker-private\nparser=missing")
	write(t, copied, original.LocalFile, "version=1\nworkers=10")

	c := resolve(t, i, settings.Options{Project: copied})
	if !c.Restricted || !c.Offline || c.Workers != 2 || len(c.Capabilities) != 3 {
		t.Fatal(c)
	}

	for key, allowed := range c.Capabilities {
		if allowed {
			t.Fatal(key)
		}
	}

	data, err := json.Marshal(c)
	if err != nil || strings.Contains(string(data), "marker-private") {
		t.Fatal("unsafe config output")
	}

	if err := i.Reset(copied); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(copied, "preferences.conf")); err != nil {
		t.Fatal(err)
	}
}

func TestRejectInvalidSettings(t *testing.T) {
	i := install(t, nil)
	for _, line := range []string{"unknown=marker-private", "workers=33", "workers=1\nworkers=2", "inputMiB=0", "dataDir=relative", "offline=marker-private"} {
		write(t, i.Dir, "preferences.conf", "version=1\n"+line)

		_, err := i.Resolve(settings.Options{})
		if err == nil || !strings.Contains(err.Error(), "line ") || strings.Contains(err.Error(), "marker-private") {
			t.Fatal(err)
		}
	}

	write(t, i.Dir, "preferences.conf", "version=2")

	if _, err := i.Resolve(settings.Options{}); err == nil {
		t.Fatal("future version accepted")
	}
}

func TestLocalOverrideCannotGrantAccess(t *testing.T) {
	i := install(t, nil)
	opts := settings.Options{Project: t.TempDir()}

	file := resolve(t, i, opts).LocalFile
	for _, line := range []string{"offline=false", "dataDir=/tmp", "worker=missing"} {
		write(t, i.Dir, file, "version=1\n"+line)

		if _, err := i.Resolve(opts); err == nil {
			t.Fatal("accepted unsafe override")
		}
	}
}
