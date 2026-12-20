package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"time"

	"github.com/asabla/Doodle/internal/adapters/settings"
	"github.com/asabla/Doodle/internal/adapters/storage"
	"github.com/asabla/Doodle/internal/server"
)

type launch struct {
	path, title                                                      string
	restricted, headless, records, imports, search, images, canvases bool
}

func (l launch) open(ctx context.Context) (server.Project, io.Closer, error) {
	install, err := installation()
	if err != nil {
		return server.Project{}, nil, err
	}

	opts := settings.Options{Project: l.path, Restricted: l.restricted}
	if l.title != "" {
		// A new directory cannot inherit trust granted to a previous project at this path.
		opts = settings.Options{Restricted: true}
	}

	cfg, err := install.Resolve(opts)
	if err != nil {
		return server.Project{}, nil, err
	}

	var p *storage.Project
	if l.title != "" {
		p, err = storage.Create(l.path, l.title)
	} else {
		p, err = storage.Open(l.path, false)
	}

	if err != nil {
		return server.Project{}, nil, err
	}

	info, err := p.Inspect(ctx)
	if err != nil {
		return server.Project{}, nil, errors.Join(err, p.Close())
	}

	var records server.Records
	if l.records {
		records = p
	}

	var imports server.Importer
	if l.imports {
		imports = p
	}

	var index server.Searcher
	if l.search {
		index = p.Index()
	}

	var images server.ImageReader
	if l.images {
		images = p
	}

	var boards server.Canvases
	if l.canvases {
		boards = p
	}

	return server.Project{
		Canvases: boards,
		Search:   index,
		Images:   images,
		Imports:  imports, InputLimit: int64(cfg.InputMiB) << 20,
		Records: records,
		ID:      info.ID, Title: info.Title, Revision: info.Revision, Format: info.Format,
		Offline: cfg.Offline, Restricted: cfg.Restricted, Workers: cfg.Workers, Headless: l.headless,
	}, p, nil
}

func owner(args []string, out io.Writer) error {
	method, path := http.MethodPost, "/"+args[0]
	switch {
	case args[0] == "status" && len(args) == 2:
		method = http.MethodGet
	case slices.Contains([]string{"approve", "approve-records", "approve-questions", "approve-library", "approve-canvas", "approve-links", "approve-manage-links"}, args[0]) && len(args) == 3 && args[2] != "":
		path += "/" + url.PathEscape(args[2])
	case args[0] == "revoke" && len(args) == 2:
	default:
		return errors.New(usage)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	response, err := server.OwnerRequest(ctx, args[1], method, path)
	if err != nil {
		return errors.New("cannot reach project owner, check the owner file printed by doodle serve")
	}

	defer func() { _ = response.Body.Close() }()

	return ownerReply(response, method, out)
}

func ownerReply(response *http.Response, method string, out io.Writer) error {
	if response.StatusCode == http.StatusNoContent && method == http.MethodPost {
		return nil
	}

	if response.StatusCode == http.StatusInternalServerError {
		return errors.New("owner rotation failed, stop and restart the server")
	}

	if response.StatusCode != http.StatusOK || method != http.MethodGet {
		return errors.New("request refused, check the owner file and request a new code")
	}

	var project server.Project
	if err := json.NewDecoder(response.Body).Decode(&project); err != nil {
		return err
	}

	return json.NewEncoder(out).Encode(project)
}
