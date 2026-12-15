package storage

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/asabla/Doodle/internal/app/extract"
	"github.com/asabla/Doodle/internal/app/research"
)

// ExtractText accepts an original version in this project. A subsequent
// attempt creates a new derivative even if its output has the same digest.
func (p *Project) ExtractText(ctx context.Context, version research.Ref, at time.Time) (Asset, error) {
	original, err := p.Asset(ctx, version)
	if err != nil {
		return Asset{}, err
	}

	if original.Acquisition == "" {
		return Asset{}, research.ErrInvalid
	}

	run := Process{Inputs: []research.Ref{version}, Parser: extract.Builtin, ParserVersion: extract.ParserVersion, Options: "lines=lf;encoding=utf8", Status: "failed"}

	result, err := p.readText(ctx, original)
	if err != nil {
		if ctx.Err() != nil {
			return Asset{}, ctx.Err()
		}

		failed, saveErr := p.Derive(ctx, original.Source, run, at, 0, nil)

		return failed, errors.Join(err, saveErr)
	}

	data, err := json.Marshal(result)
	if err != nil {
		return Asset{}, err
	}

	run.Status = "complete"

	return p.Derive(ctx, original.Source, run, at, int64(len(data)), bytes.NewReader(data))
}

func (p *Project) readText(ctx context.Context, original Asset) (extract.Manifest, error) {
	if original.Size > extract.MaxInput {
		return extract.Manifest{}, extract.ErrLimit
	}

	reader, err := p.OpenAsset(ctx, original.Version)
	if err != nil {
		return extract.Manifest{}, err
	}

	result, err := extract.Run(ctx, reader, original.Size, extract.Builtin)

	return result, errors.Join(err, reader.Close())
}
