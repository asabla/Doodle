package settings

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"strings"
)

const maxSize = 16 << 10

func (i Installation) read(name, source string, cfg *Effective) (bool, error) {
	root, err := os.OpenRoot(i.Dir)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}

	if err != nil {
		return false, errors.New("check installation preferences directory permissions")
	}

	defer func() { _ = root.Close() }()

	info, err := root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}

	if err != nil || !info.Mode().IsRegular() || info.Size() > maxSize {
		return false, fmt.Errorf("%s: use a regular preferences file up to 16 KiB", name)
	}

	file, err := root.Open(name)
	if err != nil {
		return false, fmt.Errorf("%s: check read permissions", name)
	}

	defer func() { _ = file.Close() }()

	data, err := io.ReadAll(io.LimitReader(file, maxSize+1))
	if err != nil || len(data) > maxSize {
		return false, fmt.Errorf("%s: cannot read preferences within 16 KiB", name)
	}

	if err := parse(data, source, cfg); err != nil {
		return false, fmt.Errorf("%s: %w", name, err)
	}

	return true, nil
}

func parse(data []byte, source string, cfg *Effective) error {
	lines := strings.Split(string(data), "\n")
	if strings.TrimSpace(lines[0]) != "version=1" {
		return errors.New("line 1: use version=1 or reset these preferences")
	}

	seen := map[string]bool{"version": true}

	for j, line := range lines[1:] {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		key, value, ok := strings.Cut(line, "=")
		if !ok || seen[key] {
			return fmt.Errorf("line %d: specify each setting once as name=value", j+2)
		}

		seen[key] = true
		if err := cfg.set(key, value, source); err != nil {
			return fmt.Errorf("line %d: %w", j+2, err)
		}
	}

	return nil
}

// Reset removes one local preference file. An empty project selects user
// defaults. A project reset revokes the local override on the next resolution.
func (i Installation) Reset(project string) error {
	name := "preferences.conf"

	if project != "" {
		var err error

		name, err = projectFile(project)
		if err != nil {
			return err
		}
	}

	root, err := os.OpenRoot(i.Dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	if err != nil {
		return errors.New("check installation preferences directory permissions")
	}

	defer func() { _ = root.Close() }()

	info, err := root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	if err != nil || !info.Mode().IsRegular() {
		return errors.New("reset requires a regular preferences file")
	}

	return root.Remove(name)
}
