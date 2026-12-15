package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/asabla/Doodle/internal/server"
)

const canvasUsage = "doodle canvas OWNER_FILE < request.json"

func canvas(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 2 {
		return errors.New(canvasUsage)
	}

	data, err := io.ReadAll(io.LimitReader(in, server.CanvasLimit+1))
	if err != nil || len(data) > server.CanvasLimit {
		return errors.New("expected one canvas request up to 2 MiB")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := server.CanvasRequest(ctx, args[1], data)
	if err != nil {
		return errors.New("cannot reach owner")
	}

	defer func() { _ = res.Body.Close() }()

	if res.StatusCode != http.StatusOK {
		return errors.New("canvas unavailable, check --canvases, owner access and --records for relationships")
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, server.CanvasLimit+1))

	var result struct {
		Version int    `json:"version"`
		Kind    string `json:"kind"`
	}
	if err != nil || len(body) > server.CanvasLimit || json.Unmarshal(body, &result) != nil || result.Version != 1 {
		return errors.New("invalid canvas reply")
	}

	if _, err := out.Write(body); err != nil {
		return err
	}

	if result.Kind == "error" {
		return errRejected
	}

	return nil
}
