package storage

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func imageFixture(t *testing.T, photo bool) string {
	t.Helper()

	img := image.NewNRGBA(image.Rect(0, 0, 3, 2))
	img.SetNRGBA(1, 0, color.NRGBA{255, 0, 0, 255})
	img.SetNRGBA(1, 1, color.NRGBA{0, 255, 0, 255})
	img.SetNRGBA(2, 1, color.NRGBA{12, 34, 56, 0})

	var (
		buf bytes.Buffer
		err error
	)
	if photo {
		err = jpeg.Encode(&buf, img, nil)
	} else {
		err = png.Encode(&buf, img)
	}

	if err != nil {
		t.Fatal(err)
	}

	return buf.String()
}

func imageRef(a Asset) research.ImageLocator {
	return research.ImageLocator{Version: 1, Project: a.Source.Project, ID: a.Source.ID, Original: a.Version.ID, Digest: a.Digest}
}

func TestImagePixelsAreFromOneVerifiedAcquisition(t *testing.T) {
	p, source, dir := sourceProject(t)
	old := acquire(t, p, source, "old.jpg", imageFixture(t, false))
	latest := acquire(t, p, source, "new.txt", imageFixture(t, true))
	closeProject(t, p)

	p, err := Open(dir, false)
	if err != nil {
		t.Fatal(err)
	}
	defer closeProject(t, p)

	ctx := t.Context()

	checkPhoto(t, p, latest)

	l := imageRef(old)
	l.ImageRegion = &research.ImageRegion{X: 1, Y: 0, Width: 2, Height: 2}
	got, err := p.ReadImage(ctx, l)
	want := []byte{255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0}

	sum := sha256.Sum256(want)
	if err != nil || got.Origin != "old.jpg" || got.Format != "png" || got.Locator.Original != old.Version.ID || !bytes.Equal(got.Pixels, want) || got.PixelDigest != hex.EncodeToString(sum[:]) {
		t.Fatal(got, err)
	}

	if err := os.Remove(filepath.Join(dir, "blobs", old.Digest)); err != nil {
		t.Fatal(err)
	}

	if got, err := p.ReadImage(ctx, l); err == nil || got.Pixels != nil {
		t.Fatal("missing copy resolved")
	}
}

func TestImageRefusesSubstitutionAndBadRegions(t *testing.T) {
	p, source, _ := sourceProject(t)
	defer closeProject(t, p)

	raw := imageFixture(t, false)
	a := acquire(t, p, source, "one", raw)
	other := apply(t, p, newRecord(source.Project, research.Source, "other"))
	same := acquire(t, p, other.Ref, "copy", raw)

	l := imageRef(a)
	for _, change := range []func(*research.ImageLocator){
		func(q *research.ImageLocator) { q.Project = "other" },
		func(q *research.ImageLocator) { q.Original = same.Version.ID },
		func(q *research.ImageLocator) { q.Digest = "bad" },
		func(q *research.ImageLocator) { q.Version = 2 },
		func(q *research.ImageLocator) { q.ImageRegion = &research.ImageRegion{X: 2, Width: 2, Height: 1} },
		func(q *research.ImageLocator) { q.ImageRegion = &research.ImageRegion{Y: 1, Width: 1, Height: 1 << 62} },
		func(q *research.ImageLocator) { q.ImageRegion = &research.ImageRegion{} },
	} {
		q := l
		change(&q)

		if got, err := p.ReadImage(t.Context(), q); err == nil || got.Pixels != nil {
			t.Fatal("accepted invalid image", q)
		}
	}

	apply(t, p, research.Command{Actor: "reviewer", Operation: "archive", Key: "archive", Target: source, Expected: 1})

	if _, err := p.ReadImage(t.Context(), l); !errors.Is(err, research.ErrMissing) {
		t.Fatal(err)
	}
}

func TestImageRejectsAnimationAndDamage(t *testing.T) {
	raw := imageFixture(t, false)

	animated := raw[:33] + "\x00\x00\x00\x00acTL\x00\x00\x00\x00" + raw[33:]
	if stillPNG([]byte(animated[8:])) {
		t.Fatal("animation treated as still")
	}

	for _, bad := range []string{"<svg/>", raw[:24], raw[:len(raw)-1], imageFixture(t, true)[:32], animated} {
		if _, err := decodeImage(t.Context(), []byte(bad), research.ImageLocator{}); !errors.Is(err, research.ErrImage) {
			t.Fatal(err)
		}
	}

	for _, size := range [][2]int64{{8193, 1}, {2049, 2048}, {0, 1}, {1, 1 << 60}} {
		if _, err := (research.ImageLocator{}).Resolve(size[0], size[1]); !errors.Is(err, research.ErrImage) {
			t.Fatal(size, err)
		}
	}
}

func checkPhoto(t *testing.T, p *Project, latest Asset) {
	t.Helper()

	full, err := p.ReadImage(t.Context(), imageRef(latest))
	if err != nil || full.Format != "jpeg" || full.Width != 3 || full.Height != 2 || len(full.Pixels) != 24 {
		t.Fatal(full, err)
	}
}
