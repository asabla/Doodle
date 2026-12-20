package research

import (
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

const (
	MaxImageBytes  = 8 << 20
	MaxImageSide   = 8192
	MaxImagePixels = 4 << 20
)

var ErrImage = errors.New("unsupported, damaged or oversized image")

// ImageRegion is in stored pixel order. The right and bottom edges are exclusive.
type ImageRegion struct {
	X      int64 `json:"x"`
	Y      int64 `json:"y"`
	Width  int64 `json:"width"`
	Height int64 `json:"height"`
}

type ImageLocator struct {
	Version  int    `json:"version"`
	Project  string `json:"projectId"`
	ID       string `json:"id"`
	Original string `json:"versionId"`
	Digest   string `json:"sha256"`
	*ImageRegion
}

func (l ImageLocator) Valid() bool {
	_, err := hex.DecodeString(l.Digest)

	return l.Version == 1 && token(l.Project) && token(l.ID) && token(l.Original) &&
		len(l.Digest) == 64 && err == nil && strings.ToLower(l.Digest) == l.Digest
}

// Resolve a whole image to an explicit rectangle so copied references have
// the same shape even when the request omitted coordinates.
func (l ImageLocator) Resolve(width, height int64) (ImageLocator, error) {
	if width <= 0 || height <= 0 || width > MaxImageSide || height > MaxImageSide || width*height > MaxImagePixels {
		return ImageLocator{}, ErrImage
	}

	if l.ImageRegion == nil {
		l.ImageRegion = &ImageRegion{Width: width, Height: height}
	}

	region := Selector{Kind: "region", X: l.X, Y: l.Y, Width: l.Width, Height: l.Height}

	view := View{Kind: "region", Pages: []Raster{{Width: width, Height: height}}}
	if region.Select(view).State != Exact {
		return ImageLocator{}, ErrInvalid
	}

	return l, nil
}

type ImageView struct {
	Locator     ImageLocator `json:"locator"`
	Origin      string       `json:"origin"`
	Captured    time.Time    `json:"capturedAt"`
	Format      string       `json:"format"`
	Width       int64        `json:"originalWidth"`
	Height      int64        `json:"originalHeight"`
	Reader      string       `json:"reader"`
	PixelDigest string       `json:"pixelSha256"`
	Pixels      []byte       `json:"rgba"`
}
