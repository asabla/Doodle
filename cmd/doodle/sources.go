package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"net/http"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
	"github.com/asabla/Doodle/internal/server"
)

const sourcesUsage = "doodle sources OWNER_FILE PROJECT_ID [--history] [--limit N] [--after CURSOR] [--name-stdin]"

func sources(args []string, in io.Reader, out io.Writer) error {
	if len(args) < 3 {
		return errors.New(sourcesUsage)
	}

	q, err := sourceOptions(args[2:], in)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := server.ListSources(ctx, args[1], q)
	if err != nil {
		return errors.New("cannot reach owner")
	}

	defer func() { _ = res.Body.Close() }()

	switch res.StatusCode {
	case http.StatusNotFound:
		return errors.New("start the project with --search")
	case http.StatusConflict:
		return errors.New("source list changed, repeat without --after")
	case http.StatusOK:
		return writeSources(q, res.Body, out)
	default:
		return errors.New("source list refused or unavailable")
	}
}

func sourceOptions(args []string, in io.Reader) (research.SourceQuery, error) {
	q := research.SourceQuery{Project: args[0]}
	flags := flag.NewFlagSet("sources", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.IntVar(&q.Limit, "limit", 25, "page size")
	flags.StringVar(&q.Cursor, "after", "", "next cursor")
	flags.BoolVar(&q.History, "history", false, "include earlier versions")
	filter := flags.Bool("name-stdin", false, "read a literal part of the name from standard input")

	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 {
		return q, errors.New(sourcesUsage)
	}

	if *filter {
		name, err := io.ReadAll(io.LimitReader(in, 1025))
		if err != nil || len(name) == 0 {
			return q, errors.New("expected a name filter on standard input")
		}

		q.Name = string(name)
	}

	if !q.Valid() {
		return q, errors.New(sourcesUsage)
	}

	return q, nil
}

func writeSources(q research.SourceQuery, in io.Reader, out io.Writer) error {
	const maxPage = 1 << 20

	data, err := io.ReadAll(io.LimitReader(in, maxPage+1))

	var page research.SourcePage
	if err != nil || len(data) > maxPage || json.Unmarshal(data, &page) != nil || page.Version != 1 || page.Project != q.Project ||
		page.Items == nil || len(page.Items) > q.Limit || page.Total < len(page.Items) {
		return errors.New("invalid source list")
	}

	return json.NewEncoder(out).Encode(page)
}
