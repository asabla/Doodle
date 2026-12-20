package main

import (
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"

	"github.com/asabla/Doodle/internal/server"
)

const usage = "usage: doodle version | licenses | serve [--port 0] [--project DIR [--create TITLE] [--restricted] [--headless] [--records] [--imports] [--search [--images]] [--canvases]] | status OWNER_FILE | approve OWNER_FILE CODE | approve-records OWNER_FILE CODE | approve-questions OWNER_FILE CODE | approve-library OWNER_FILE CODE | approve-canvas OWNER_FILE CODE | approve-links OWNER_FILE CODE | approve-manage-links OWNER_FILE CODE | revoke OWNER_FILE | config show|reset|revoke\n" + recordUsage + "\n" + importUsage + "\n" + sourcesUsage + "\n" + searchUsage + "\n" + imageUsage + "\n" + passageUsage + "\n" + canvasUsage + "\ndoodle questions OWNER_FILE < request.json"

//go:embed NOTICES.txt
var notices string

var version = "dev"

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)

		if errors.Is(err, errRejected) || errors.Is(err, errIncomplete) {
			os.Exit(2)
		}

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
	case "version", "--version", "licenses":
		return printBuildInfo(args, out)
	case "status", "approve", "approve-records", "approve-questions", "approve-library", "approve-canvas", "approve-links", "approve-manage-links", "revoke":
		return owner(args, out)
	case "init":
		return initProject(args, out)
	case "note", "edit", "show", "call", "batch", "list", "changes":
		return recordCommand(args, os.Stdin, out)
	case "preview", "add":
		return ingest(args, os.Stdin, out)
	case "canvas", "questions":
		return projectRequest(args, os.Stdin, out)
	case "image":
		return readImage(args, os.Stdin, out)
	case "passage":
		return passage(args, os.Stdin, out)
	case "sources":
		return sources(args, os.Stdin, out)
	case "search":
		return search(args, os.Stdin, out)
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

	var project launch
	flags.Func("project", "Open a project directory for writing", required(&project.path))
	flags.Func("create", "Create a new project with this title", required(&project.title))
	flags.BoolVar(&project.restricted, "restricted", false, "Ignore project overrides and force offline mode")
	flags.BoolVar(&project.headless, "headless", false, "Allow project access only over the private CLI connection")
	flags.BoolVar(&project.records, "records", false, "Enable owner note mutations and project change reads")
	flags.BoolVar(&project.imports, "imports", false, "Accept file uploads from the owner CLI")
	flags.BoolVar(&project.search, "search", false, "Enable the source list, search and passage reads. Browser library access also requires --records and approve-library")
	flags.BoolVar(&project.images, "images", false, "Allow the owner and library or canvas tabs to read PNG and JPEG pixels. Requires --search")
	flags.BoolVar(&project.canvases, "canvases", false, "Enable canvas operations. Browser editing requires --search --records and approve-canvas")
	port := flags.Int("port", 0, "Loopback port. Zero selects an available port.")

	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			flags.SetOutput(out)
			flags.PrintDefaults()

			return nil
		}

		return err
	}

	if project.images && !project.search || flags.NArg() != 0 || *port < 0 || *port > 65535 {
		return errors.New(usage)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var open server.Open
	if project.path != "" {
		open = func() (server.Project, io.Closer, error) { return project.open(ctx) }
	} else if project != (launch{}) {
		return errors.New(usage)
	}

	return server.Start(ctx, *port, version, out, open)
}

func required(value *string) func(string) error {
	return func(arg string) error {
		if arg == "" {
			return errors.New("expected a nonempty value")
		}

		*value = arg

		return nil
	}
}

func printBuildInfo(args []string, out io.Writer) error {
	if len(args) != 1 {
		return errors.New(usage)
	}

	if args[0] == "licenses" {
		_, err := io.WriteString(out, notices)
		return err
	}

	_, err := fmt.Fprintln(out, "doodle", version)

	return err
}
