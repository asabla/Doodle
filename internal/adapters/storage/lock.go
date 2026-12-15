//go:build linux || darwin

package storage

import (
	"encoding/binary"
	"errors"
	"io"
	"os"
	"syscall"
)

// Lock the directory itself. A stale PID file must never permit a takeover.
func lock(path string, readOnly bool) (*os.File, error) {
	dir, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	info, err := dir.Stat()
	if err != nil || !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return nil, errors.Join(errors.New("select a private project directory with mode 0700"), dir.Close())
	}

	mode := syscall.LOCK_EX
	if readOnly {
		mode = syscall.LOCK_SH
	}

	if err := syscall.Flock(int(dir.Fd()), mode|syscall.LOCK_NB); err != nil {
		if errors.Is(err, syscall.EWOULDBLOCK) {
			err = ErrBusy
		}

		return nil, errors.Join(err, dir.Close())
	}

	return dir, nil
}

func checkFiles(path string) error {
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		info, err := os.Lstat(path + suffix)
		if suffix != "" && errors.Is(err, os.ErrNotExist) {
			continue
		}

		if err != nil {
			return err
		}

		if suffix == "-wal" || suffix == "-shm" {
			return errors.New("unsupported WAL sidecar, restore a closed project")
		}

		if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Sys().(*syscall.Stat_t).Nlink != 1 {
			return errors.New("project metadata must be private regular files without links")
		}
	}

	return checkHeader(path)
}

func checkHeader(path string) error {
	// Check the header before SQLite can recover a journal from a newer format.
	f, err := os.Open(path)
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	var header [100]byte
	if _, err := io.ReadFull(f, header[:]); err != nil {
		return err
	}

	if string(header[:16]) != "SQLite format 3\x00" || header[18] != 1 || header[19] != 1 {
		return errors.New("expected rollback journal SQLite metadata")
	}

	if binary.BigEndian.Uint32(header[60:64]) > uint32(len(steps)) {
		return ErrNewer
	}

	return nil
}
