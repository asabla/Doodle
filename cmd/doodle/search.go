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

const searchUsage = "doodle search OWNER_FILE PROJECT_ID [--history] [--kind source|question|note] [--limit N] [--after CURSOR] [--rebuild] < phrase"

var errIncomplete = errors.New("incomplete search, inspect the coverage gaps")

func search(args []string, in io.Reader, out io.Writer) error {
	if len(args) < 3 {
		return errors.New(searchUsage)
	}

	q, err := searchOptions(args[2:], in)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := server.Query(ctx, args[1], q)
	if err != nil {
		return errors.New("cannot reach owner")
	}

	defer func() { _ = res.Body.Close() }()

	switch res.StatusCode {
	case http.StatusNotFound:
		return errors.New("start the project with --search")
	case http.StatusConflict:
		return errors.New("search changed, repeat without --after")
	case http.StatusOK:
	default:
		return errors.New("search refused or unavailable")
	}

	var result research.Results
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&result) != nil || result.Version != 1 || result.Project != q.Project || result.Matches == nil || result.Gaps == nil {
		return errors.New("invalid search reply")
	}

	if err := json.NewEncoder(out).Encode(result); err != nil {
		return err
	}

	if result.Incomplete > 0 {
		return errIncomplete
	}

	return nil
}

func searchOptions(args []string, in io.Reader) (research.Search, error) {
	q := research.Search{Project: args[0]}
	flags := flag.NewFlagSet("search", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	kind := flags.String("kind", "", "record type")
	flags.IntVar(&q.Limit, "limit", 25, "page size")
	flags.StringVar(&q.Cursor, "after", "", "next cursor")
	flags.BoolVar(&q.History, "history", false, "include previous original versions")
	flags.BoolVar(&q.Rebuild, "rebuild", false, "rebuild the in-memory index")

	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 {
		return q, errors.New(searchUsage)
	}

	phrase, err := io.ReadAll(io.LimitReader(in, 1025))
	q.Phrase = string(phrase)

	q.Kind = research.Kind(*kind)
	if err != nil || !q.Valid() {
		return q, errors.New(searchUsage)
	}

	return q, nil
}
