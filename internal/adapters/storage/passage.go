package storage

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"github.com/asabla/Doodle/internal/app/research"
)

// Passage never reads an index excerpt. Verify the bytes actually returned by
// the reader even if a cached match or a newer acquisition is available.
func (i *Index) Passage(ctx context.Context, l research.TextLocator) (research.Passage, error) {
	if !l.Valid() {
		return research.Passage{}, research.ErrInvalid
	}

	asset, err := i.p.Asset(ctx, research.Ref{Project: l.Project, ID: l.Original})
	if err != nil {
		return research.Passage{}, err
	}

	if asset.Source.ID != l.ID || asset.Acquisition == "" || asset.Digest != l.Digest {
		return research.Passage{}, research.ErrMissing
	}

	manifest, err := i.p.readText(ctx, asset)
	if err != nil {
		return research.Passage{}, err
	}

	digest := sha256.Sum256([]byte(manifest.Text))
	if hex.EncodeToString(digest[:]) != l.Digest {
		return research.Passage{}, errors.New("source content changed")
	}

	selection := research.Selector{Kind: "text", Start: l.Start, End: l.End}

	match := selection.Select(research.View{Kind: "text", Text: manifest.Text})
	if match.State != research.Exact {
		return research.Passage{}, research.ErrInvalid
	}

	source, err := i.p.Record(ctx, asset.Source)
	if err != nil {
		return research.Passage{}, err
	}

	if source.Archived || source.Kind != research.Source {
		return research.Passage{}, research.ErrMissing
	}

	return research.Passage{
		Locator: l, Origin: asset.Origin, Captured: asset.At, Parser: manifest.Parser, ParserVersion: manifest.ParserVersion,
		Before: manifest.Text[:l.Start], Quote: match.Quote, After: manifest.Text[l.End:],
	}, nil
}
