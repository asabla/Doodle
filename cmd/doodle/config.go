package main

import (
	"encoding/json"
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"

	"github.com/asabla/Doodle/internal/adapters/settings"
)

const configUsage = "expected doodle config show [--project DIR] [--restricted] [--offline true|false] [--workers N] [--input-mib N] [--data-dir DIR] | reset | revoke --project DIR"

func installation() (settings.Installation, error) {
	dir, err := os.UserConfigDir()
	if err != nil || !filepath.IsAbs(dir) {
		return settings.Installation{}, errors.New("set an absolute user configuration directory")
	}

	return settings.Installation{Dir: filepath.Join(dir, "doodle"), Lookup: os.LookupEnv}, nil
}

func config(args []string, out io.Writer) error {
	install, err := installation()
	if err != nil {
		return err
	}

	switch {
	case len(args) == 1 && args[0] == "reset":
		return install.Reset("")
	case len(args) == 3 && args[0] == "revoke" && args[1] == "--project" && args[2] != "":
		return install.Reset(args[2])
	case len(args) > 0 && args[0] == "show":
		opts, err := configOptions(args[1:])
		if err != nil {
			return err
		}

		cfg, err := install.Resolve(opts)
		if err != nil {
			return err
		}

		return json.NewEncoder(out).Encode(cfg)
	default:
		return errors.New(configUsage)
	}
}

func configOptions(args []string) (settings.Options, error) {
	opts := settings.Options{Overrides: map[string]string{}}
	flags := flag.NewFlagSet("config show", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&opts.Project, "project", "", "Local project directory")
	flags.BoolVar(&opts.Restricted, "restricted", false, "Ignore project overrides and force offline mode")

	for name, key := range map[string]string{"data-dir": "dataDir", "workers": "workers", "input-mib": "inputMiB", "offline": "offline"} {
		flags.Func(name, key, func(s string) error {
			opts.Overrides[key] = s
			return nil
		})
	}

	if err := flags.Parse(args); err != nil || flags.NArg() != 0 {
		return opts, errors.New(configUsage)
	}

	return opts, nil
}
