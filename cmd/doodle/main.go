package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"

	"github.com/asabla/Doodle/internal/server"
)

const usage = "usage: doodle version | doodle serve [--port 0] | doodle config show|reset|revoke"

var version = "dev"

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer) error {
	if len(args) == 0 {
		return errors.New(usage)
	}

	switch args[0] {
	case "help", "-h", "--help":
		_, err := fmt.Fprintln(out, usage)
		return err
	case "version", "--version":
		if len(args) != 1 {
			return errors.New(usage)
		}

		_, err := fmt.Fprintln(out, "doodle", version)

		return err
	case "config":
		return config(args[1:], out)
	case "serve":
		return serve(args[1:], out)
	default:
		return fmt.Errorf("unknown command %q. %s", args[0], usage)
	}
}

func serve(args []string, out io.Writer) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	port := flags.Int("port", 0, "Loopback port. Zero selects an available port.")

	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			flags.SetOutput(out)
			flags.PrintDefaults()

			return nil
		}

		return err
	}

	if flags.NArg() != 0 || *port < 0 || *port > 65535 {
		return errors.New("expected doodle serve [--port 0..65535]")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	return server.Start(ctx, *port, version, out)
}
