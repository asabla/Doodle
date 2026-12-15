package storage

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"strings"
)

var (
	ErrCorrupt   = errors.New("source content does not match its stored size or digest")
	ErrSize      = errors.New("stream does not match its declared size")
	ErrNoContent = errors.New("version has no stored content")
	ErrDisk      = errors.New("source files require a disk project")
)

func (p *Project) fileRoot() (*os.Root, error) {
	if p.dir == nil {
		return nil, ErrDisk
	}

	info, err := p.dir.Stat()
	if err != nil {
		return nil, err
	}

	root, err := os.OpenRoot(p.dir.Name())
	if err != nil {
		return nil, err
	}

	current, err := root.Stat(".")
	if err != nil || !os.SameFile(info, current) {
		return nil, errors.Join(errors.New("project directory changed"), root.Close())
	}

	return root, nil
}

func checkDirectory(root *os.Root, name string) error {
	info, err := root.Lstat(name)
	if err != nil {
		return err
	}

	if !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return errors.New("expected a private project subdirectory")
	}

	return nil
}

func syncDirectory(root *os.Root, name string) error {
	dir, err := root.Open(name)
	if err != nil {
		return err
	}

	return errors.Join(dir.Sync(), dir.Close())
}

func prepareFiles(root *os.Root) error {
	for _, dir := range []string{"staging", "blobs"} {
		if err := root.Mkdir(dir, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
			return err
		}

		if err := checkDirectory(root, dir); err != nil {
			return err
		}
	}

	return syncDirectory(root, ".")
}

// Do not let io.Copy use an underlying WriterTo and bypass cancellation.
type cancellable struct {
	ctx context.Context
	src io.Reader
}

func (r cancellable) Read(buf []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}

	return r.src.Read(buf)
}

func digest(ctx context.Context, dst io.Writer, src io.Reader, size int64) (string, error) {
	if size < 0 || size > 1<<62 {
		return "", ErrSize
	}

	sum := sha256.New()
	limited := io.LimitReader(cancellable{ctx, src}, size+1)

	n, err := io.Copy(io.MultiWriter(dst, sum), limited)
	if err != nil {
		return "", err
	}

	if n != size {
		return "", ErrSize
	}

	return hex.EncodeToString(sum.Sum(nil)), ctx.Err()
}

func install(ctx context.Context, root *os.Root, src io.Reader, size int64) (string, error) {
	return installExpected(ctx, root, src, size, "")
}

func installExpected(ctx context.Context, root *os.Root, src io.Reader, size int64, expected string) (string, error) {
	if err := prepareFiles(root); err != nil {
		return "", err
	}

	name := "staging/" + rand.Text() + ".part"

	file, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}

	defer func() { _ = root.Remove(name) }()

	hash, err := digest(ctx, file, src, size)
	if err == nil {
		err = file.Sync()
	}

	if err := errors.Join(err, file.Close()); err != nil {
		return "", err
	}

	if err := ctx.Err(); err != nil {
		return "", err
	}

	if expected != "" && hash != expected {
		return "", ErrCorrupt
	}

	// A link publishes the complete file without replacing an earlier delivery.
	if err := root.Link(name, "blobs/"+hash); err != nil {
		if !errors.Is(err, os.ErrExist) {
			return "", err
		}

		existing, err := verified(ctx, root, hash, size)
		if err != nil {
			return "", err
		}

		if err := existing.Close(); err != nil {
			return "", err
		}
	}

	if err := syncDirectory(root, "blobs"); err != nil {
		return "", err
	}

	return hash, nil
}

// Verify before returning any bytes. Never reopen the path after checking it.
func verified(ctx context.Context, root *os.Root, hash string, size int64) (*os.File, error) {
	if err := checkDirectory(root, "blobs"); err != nil {
		return nil, err
	}

	if _, err := hex.DecodeString(hash); err != nil || len(hash) != 64 || strings.ToLower(hash) != hash {
		return nil, ErrCorrupt
	}

	path := "blobs/" + hash

	info, err := root.Lstat(path)
	if err != nil {
		return nil, err
	}

	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() != size {
		return nil, ErrCorrupt
	}

	f, err := root.Open(path)
	if err != nil {
		return nil, err
	}

	got, err := digest(ctx, io.Discard, f, size)
	if err != nil {
		return nil, errors.Join(err, f.Close())
	}

	if got != hash {
		return nil, errors.Join(ErrCorrupt, f.Close())
	}

	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, errors.Join(err, f.Close())
	}

	return f, nil
}
