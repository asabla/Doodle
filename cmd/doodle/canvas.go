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

func projectRequest(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 2 {
		return errors.New("expected an owner file and one JSON request on standard input")
	}

	send := server.CanvasRequest
	limit := int64(server.CanvasLimit)
	expected := "expected one canvas request up to 2 MiB"
	unavailable := "canvas unavailable, check --canvases, owner access and --records for relationships"

	if args[0] == "questions" {
		send = server.QuestionRequest
		limit = server.RequestLimit
		expected = "expected one question request up to 64 KiB"
		unavailable = "questions unavailable, check --records and owner access"
	}

	data, err := io.ReadAll(io.LimitReader(in, limit+1))
	if err != nil || int64(len(data)) > limit {
		return errors.New(expected)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := send(ctx, args[1], data)
	if err != nil {
		return errors.New("cannot reach owner")
	}

	defer func() { _ = res.Body.Close() }()

	if res.StatusCode != http.StatusOK {
		return errors.New(unavailable)
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, server.CanvasLimit+1))

	var result struct {
		Version int    `json:"version"`
		Kind    string `json:"kind"`
	}
	if err != nil || len(body) > server.CanvasLimit || json.Unmarshal(body, &result) != nil || result.Version != 1 {
		return errors.New("invalid project reply")
	}

	if _, err := out.Write(body); err != nil {
		return err
	}

	if result.Kind == "error" {
		return errRejected
	}

	return nil
}
