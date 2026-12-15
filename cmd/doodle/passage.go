package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/asabla/Doodle/internal/server"
)

const passageUsage = "doodle passage OWNER_FILE < locator.json"

func passage(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 2 {
		return errors.New(passageUsage)
	}

	data, err := io.ReadAll(io.LimitReader(in, server.RequestLimit+1))
	if err != nil || len(data) > server.RequestLimit {
		return errors.New("expected a locator of at most 64 KiB")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := server.OpenPassage(ctx, args[1], data)
	if err != nil {
		return errors.New("cannot reach owner")
	}

	defer func() { _ = res.Body.Close() }()

	switch res.StatusCode {
	case http.StatusOK:
		_, err = io.Copy(out, res.Body)
		return err
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return errors.New("invalid locator, check the project and UTF-8 byte range")
	case http.StatusNotFound:
		return errors.New("original unavailable, check the version, digest and --search")
	default:
		return errors.New("passage request refused")
	}
}
