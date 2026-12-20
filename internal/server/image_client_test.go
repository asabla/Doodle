package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"

	"github.com/asabla/Doodle/internal/app/research"
)

func TestImageReplyRejectsMisattributedOrIncompletePixels(t *testing.T) {
	locator := research.ImageLocator{Version: 1, ID: "photo", Original: "first", Project: "north", Digest: strings.Repeat("a", 64)}
	view := research.ImageView{Reader: "doodle.rgba8.stored.v1", Width: 1, Height: 1, Locator: locator, Pixels: []byte{1, 2, 3, 255}}
	view.Locator.ImageRegion = &research.ImageRegion{Width: 1, Height: 1}
	sum := sha256.Sum256(view.Pixels)
	view.PixelDigest = hex.EncodeToString(sum[:])

	for _, change := range []func(*research.ImageView){
		func(v *research.ImageView) { v.Locator.Original = "second" },
		func(v *research.ImageView) { v.Locator.ImageRegion = nil },
		func(v *research.ImageView) { v.Width = 2 },
		func(v *research.ImageView) { v.PixelDigest = locator.Digest },
		func(v *research.ImageView) { v.Pixels = v.Pixels[:3] },
		func(v *research.ImageView) { v.Reader = "rotated" },
	} {
		bad := view
		change(&bad)

		data, err := json.Marshal(bad)
		if err != nil {
			t.Fatal(err)
		}

		if result, err := imageReply(bytes.NewReader(data), locator); err == nil || result.Pixels != nil {
			t.Fatal("bad image accepted")
		}
	}
}
