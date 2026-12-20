package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
	"io"

	"github.com/asabla/Doodle/internal/app/research"
)

func (p *Project) ReadImage(ctx context.Context, l research.ImageLocator) (research.ImageView, error) {
	if !l.Valid() {
		return research.ImageView{}, research.ErrInvalid
	}

	a, err := p.Asset(ctx, research.Ref{Project: l.Project, ID: l.Original})
	if err != nil || a.Acquisition == "" || a.Source.ID != l.ID || a.Digest != l.Digest {
		return research.ImageView{}, research.ErrMissing
	}

	if a.Size <= 0 || a.Size > research.MaxImageBytes {
		return research.ImageView{}, research.ErrImage
	}

	data, err := p.imageBytes(ctx, a)
	if err != nil {
		return research.ImageView{}, err
	}

	view, err := decodeImage(ctx, data, l)
	if err != nil {
		return research.ImageView{}, err
	}

	source, err := p.Record(ctx, a.Source)
	if err != nil || source.Archived || source.Kind != research.Source {
		return research.ImageView{}, research.ErrMissing
	}

	view.Origin = a.Origin
	view.Captured = a.At

	return view, nil
}

func (p *Project) imageBytes(ctx context.Context, a Asset) ([]byte, error) {
	f, err := p.OpenAsset(ctx, a.Version)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, a.Size+1))
	if err != nil {
		return nil, err
	}

	sum := sha256.Sum256(data)
	if int64(len(data)) != a.Size || hex.EncodeToString(sum[:]) != a.Digest {
		return nil, ErrCorrupt
	}

	return data, ctx.Err()
}

// An APNG default frame may differ from every frame in the animation.
// Refuse the entire file rather than silently presenting a still.
func stillPNG(data []byte) bool {
	for len(data) >= 12 {
		size := uint64(binary.BigEndian.Uint32(data)) + 12
		if size > uint64(len(data)) {
			return false
		}

		switch string(data[4:8]) {
		case "acTL", "fcTL", "fdAT":
			return false
		case "IEND":
			return size == uint64(len(data))
		}

		data = data[size:]
	}

	return false
}

func decodeImage(ctx context.Context, data []byte, l research.ImageLocator) (research.ImageView, error) {
	format := "jpeg"
	config, decode := jpeg.DecodeConfig, jpeg.Decode

	if bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		if !stillPNG(data[8:]) {
			return research.ImageView{}, research.ErrImage
		}

		format, config, decode = "png", png.DecodeConfig, png.Decode
	}

	header, err := config(bytes.NewReader(data))
	if err != nil {
		return research.ImageView{}, research.ErrImage
	}

	width, height := int64(header.Width), int64(header.Height)

	selected, err := l.Resolve(width, height)
	if err != nil {
		return research.ImageView{}, err
	}

	if err := ctx.Err(); err != nil {
		return research.ImageView{}, err
	}

	img, err := decode(bytes.NewReader(data))
	if err != nil || img.Bounds() != image.Rect(0, 0, header.Width, header.Height) {
		return research.ImageView{}, research.ErrImage
	}

	pixels, err := imagePixels(ctx, img, selected)
	if err != nil {
		return research.ImageView{}, err
	}

	sum := sha256.Sum256(pixels)

	return research.ImageView{
		Locator: selected, Format: format, Width: width, Height: height,
		Reader: "doodle.rgba8.stored.v1", PixelDigest: hex.EncodeToString(sum[:]), Pixels: pixels,
	}, nil
}

// Send only straight-alpha RGBA8 pixels. Do not copy metadata or the RGB
// samples that a fully transparent pixel could conceal.
func imagePixels(ctx context.Context, img image.Image, l research.ImageLocator) ([]byte, error) {
	dst := image.NewNRGBA(image.Rect(0, 0, int(l.Width), int(l.Height)))
	for y := 0; y < int(l.Height); y++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		draw.Draw(dst, image.Rect(0, y, int(l.Width), y+1), img, image.Pt(int(l.X), int(l.Y)+y), draw.Src)
	}

	for i := 3; i < len(dst.Pix); i += 4 {
		if dst.Pix[i] == 0 {
			clear(dst.Pix[i-3 : i])
		}
	}

	return dst.Pix, nil
}
