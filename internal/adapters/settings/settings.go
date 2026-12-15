// Package settings resolves installation-owned preferences. Project content
// is never an input to the configuration parser.
package settings

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Options struct {
	Project    string
	Restricted bool
	Overrides  map[string]string
}

// Effective is safe to show to the local owner. Credentials and file contents
// have no representation. A data path is private and must stay out of logs.
type Effective struct {
	Version      int               `json:"version"`
	DataDir      string            `json:"dataDir"`
	Offline      bool              `json:"offline"`
	Workers      int               `json:"workers"`
	InputMiB     int               `json:"inputMiB"`
	Origins      map[string]string `json:"origins"`
	Restricted   bool              `json:"restricted"`
	LocalFile    string            `json:"localFile,omitempty"`
	Capabilities map[string]bool   `json:"capabilities"`
}

type Installation struct {
	Dir    string
	Lookup func(string) (string, bool)
}

func (i Installation) Resolve(opts Options) (Effective, error) {
	cfg := Effective{
		Version: 1, DataDir: filepath.Join(i.Dir, "data"), Offline: true, Workers: 2, InputMiB: 64,
		Origins:      map[string]string{"dataDir": "default", "offline": "default", "workers": "default", "inputMiB": "default"},
		Capabilities: map[string]bool{"externalWorker": false, "remoteProvider": false, "fileTree": false},
	}
	if _, err := i.read("preferences.conf", "user", &cfg); err != nil {
		return Effective{}, err
	}

	if opts.Project != "" {
		file, err := projectFile(opts.Project)
		if err != nil {
			return Effective{}, err
		}

		cfg.LocalFile = file

		cfg.Restricted = true
		if !opts.Restricted {
			found, err := i.read(file, "project", &cfg)
			if err != nil {
				return Effective{}, err
			}

			cfg.Restricted = !found
		}
	}

	if err := i.applyEnvironment(&cfg); err != nil {
		return Effective{}, err
	}

	for key, value := range opts.Overrides {
		if err := cfg.set(key, value, "command"); err != nil {
			return Effective{}, err
		}
	}

	if cfg.Restricted || opts.Restricted {
		cfg.Restricted = true
		cfg.Offline = true
		cfg.Origins["offline"] = "restricted"
	}

	return cfg, nil
}

func (i Installation) applyEnvironment(cfg *Effective) error {
	for _, pair := range [][2]string{
		{"DOODLE_DATA_DIR", "dataDir"},
		{"DOODLE_OFFLINE", "offline"},
		{"DOODLE_WORKERS", "workers"},
		{"DOODLE_INPUT_MIB", "inputMiB"},
	} {
		if value, ok := i.Lookup(pair[0]); ok {
			if err := cfg.set(pair[1], value, "environment"); err != nil {
				return fmt.Errorf("%s: %w", pair[0], err)
			}
		}
	}

	return nil
}

func (c *Effective) set(key, value, source string) error {
	switch key {
	case "workers", "inputMiB":
		n, err := resourceLimit(key, value, source)
		if err != nil {
			return err
		}

		if key == "workers" {
			c.Workers = n
		} else {
			c.InputMiB = n
		}
	case "offline":
		if value != "true" && value != "false" {
			return fmt.Errorf("%s: set offline to true or false", source)
		}

		if source == "project" && value == "false" {
			return errors.New("project: remove offline=false, only the machine owner may request online mode")
		}

		c.Offline = value == "true"
	case "dataDir":
		if source == "project" || !filepath.IsAbs(value) || strings.ContainsAny(value, "\x00\r\n") {
			return fmt.Errorf("%s: set an absolute dataDir outside project preferences", source)
		}

		c.DataDir = filepath.Clean(value)
	default:
		return fmt.Errorf("%s: remove unknown setting, use dataDir, offline, workers or inputMiB", source)
	}

	c.Origins[key] = source

	return nil
}

func projectFile(path string) (string, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return "", errors.New("select a local project directory")
	}

	canonical, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", errors.New("select an existing project directory")
	}

	info, err := os.Stat(canonical)
	if err != nil || !info.IsDir() {
		return "", errors.New("select a project directory")
	}

	return fmt.Sprintf("project-%x.conf", sha256.Sum256([]byte(canonical))), nil
}

func resourceLimit(key, value, source string) (int, error) {
	limit := 32
	if key == "inputMiB" {
		limit = 4096
	}

	n, err := strconv.Atoi(value)
	if err != nil || n < 1 || n > limit {
		return 0, fmt.Errorf("%s: set %s to an integer from 1 to %d", source, key, limit)
	}

	return n, nil
}
