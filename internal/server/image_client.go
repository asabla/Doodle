package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/asabla/Doodle/internal/app/research"
)

var errImageReply = errors.New("invalid image reply")

func OpenImage(ctx context.Context, file string, data []byte) (research.ImageView, error) {
	var request research.ImageLocator
	if json.Unmarshal(data, &request) != nil {
		return research.ImageView{}, research.ErrInvalid
	}

	locator, ok := imageRequest(data, request.Project)
	if !ok {
		return research.ImageView{}, research.ErrInvalid
	}

	response, err := ownerRequest(ctx, file, http.MethodPost, imagePath, bytes.NewReader(data))
	if err != nil {
		return research.ImageView{}, errors.New("cannot reach owner")
	}

	defer func() { _ = response.Body.Close() }()

	switch response.StatusCode {
	case http.StatusOK:
		return imageReply(response.Body, locator)
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return research.ImageView{}, research.ErrInvalid
	case http.StatusUnsupportedMediaType:
		return research.ImageView{}, research.ErrImage
	case http.StatusTooManyRequests:
		return research.ImageView{}, errors.New("image reader busy")
	default:
		return research.ImageView{}, errors.New("image unavailable, check the version, digest and --search --images")
	}
}

// Verify the entire reply before any pixels reach stdout. Allow space for
// base64 expansion of a full raster and for the acquisition metadata.
func imageReply(body io.Reader, request research.ImageLocator) (research.ImageView, error) {
	const limit = 24 << 20

	var view research.ImageView

	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil || len(data) > limit || json.Unmarshal(data, &view) != nil || view.Reader != "doodle.rgba8.stored.v1" {
		return research.ImageView{}, errImageReply
	}

	expected, err := request.Resolve(view.Width, view.Height)
	if err != nil || view.Locator.ImageRegion == nil || *view.Locator.ImageRegion != *expected.ImageRegion {
		return research.ImageView{}, errImageReply
	}

	// Compare the remaining identity fields independently of the region pointer.
	actual := view.Locator
	actual.ImageRegion = expected.ImageRegion
	sum := sha256.Sum256(view.Pixels)

	if actual != expected || int64(len(view.Pixels)) != 4*expected.Width*expected.Height || hex.EncodeToString(sum[:]) != view.PixelDigest {
		return research.ImageView{}, errImageReply
	}

	return view, nil
}
