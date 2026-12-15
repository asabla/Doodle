//go:build !linux && !darwin

package storage

import (
	"errors"
	"os"
)

var errPlatform = errors.New("project locks require Linux or macOS")

func lock(string, bool) (*os.File, error) { return nil, errPlatform }
func checkFiles(string) error             { return errPlatform }
