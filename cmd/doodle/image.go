package main

import (
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
	"github.com/asabla/Doodle/internal/server"
)

const imageUsage = "doodle image OWNER_FILE [--png] < locator.json"

func readImage(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 2 && (len(args) != 3 || args[2] != "--png") {
		return errors.New(imageUsage)
	}

	data, err := io.ReadAll(io.LimitReader(in, server.RequestLimit+1))
	if err != nil || len(data) > server.RequestLimit {
		return errors.New("expected an image locator of at most 64 KiB")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	view, err := server.OpenImage(ctx, args[1], data)
	if errors.Is(err, research.ErrInvalid) {
		return errors.New("invalid image locator, check the project and pixel bounds")
	}

	if err != nil {
		return err
	}

	if len(args) == 2 {
		return json.NewEncoder(out).Encode(view)
	}

	w, h := int(view.Locator.Width), int(view.Locator.Height)
	pixels := image.NRGBA{Pix: view.Pixels, Stride: w * 4, Rect: image.Rect(0, 0, w, h)}

	return png.Encode(out, &pixels)
}
