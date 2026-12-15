package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/asabla/Doodle/internal/app/research"
	"github.com/asabla/Doodle/internal/server"
)

const importUsage = "doodle preview FILE_OR_DIR | doodle add OWNER_FILE PROJECT_ID BATCH_KEY FILE_OR_DIR (use - for stdin)"

type entry struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Status      string            `json:"status"`
	Reason      string            `json:"reason,omitempty"`
	Type        string            `json:"type,omitempty"`
	Size        int64             `json:"size"`
	Digest      string            `json:"sha256,omitempty"`
	DuplicateOf string            `json:"duplicateOf,omitempty"`
	Receipt     *research.Receipt `json:"receipt,omitempty"`
}

type report struct {
	Version  int     `json:"version"`
	Entries  []entry `json:"entries"`
	Accepted int     `json:"accepted"`
	Ready    int     `json:"ready"`
	Skipped  int     `json:"skipped"`
	Failed   int     `json:"failed"`
}

type intake struct {
	owner, project, key string
	seen                map[string]string
	report              report
}

func ingest(args []string, in io.Reader, out io.Writer) error {
	batch := intake{seen: map[string]string{}, report: report{Version: 1, Entries: []entry{}}}

	switch {
	case args[0] == "add" && len(args) == 5 && args[1] != "" && args[2] != "" && args[3] != "":
		batch.owner, batch.project, batch.key = args[1], args[2], args[3]
	case args[0] == "preview" && len(args) == 2:
	default:
		return errors.New(importUsage)
	}

	path := args[len(args)-1]
	if path == "-" {
		batch.stdin(in)
	} else {
		batch.walk(path)
	}

	if err := json.NewEncoder(out).Encode(batch.report); err != nil {
		return err
	}

	if batch.report.Failed > 0 {
		return errRejected
	}

	return nil
}

func (b *intake) append(e entry) {
	e.ID = fmt.Sprintf("%x", sha256.Sum256([]byte(e.Name)))

	b.report.Entries = append(b.report.Entries, e)
	switch e.Status {
	case "ready":
		b.report.Ready++
	case "accepted":
		b.report.Accepted++
	case "skipped":
		b.report.Skipped++
	default:
		b.report.Failed++
	}
}

func (b *intake) stdin(in io.Reader) {
	f, err := os.CreateTemp("", "doodle-input-*")
	if err != nil {
		b.append(entry{Name: "stdin", Status: "failed", Reason: "staging"})
		return
	}

	defer func() { _ = f.Close() }()
	// Remove the name immediately. An interrupted pipe cannot leave a plaintext spool.
	if err := os.Remove(f.Name()); err != nil {
		b.append(entry{Name: "stdin", Status: "failed", Reason: "staging"})
		return
	}

	const limit = 64 << 20

	n, err := io.Copy(f, io.LimitReader(in, limit+1))
	if err != nil || n > limit {
		b.append(entry{Name: "stdin", Status: "failed", Reason: "inputOrLimit"})
		return
	}

	b.inspect("stdin", "stdin", f)
}

// Use a rooted file system. A link is listed as an exclusion and never
// selected as an input. An unreadable directory gets its own failed entry.
func (b *intake) walk(path string) {
	base := filepath.Base(path)

	info, err := os.Lstat(path)
	if err != nil {
		b.append(entry{Name: base, Status: "failed", Reason: "unreadable"})
		return
	}

	if !info.IsDir() {
		b.file(base, path, nil, info)
		return
	}

	root, err := os.OpenRoot(path)
	if err != nil {
		b.append(entry{Name: base, Status: "failed", Reason: "unreadable"})
		return
	}

	defer func() { _ = root.Close() }()

	err = fs.WalkDir(root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			b.append(entry{Name: name, Status: "failed", Reason: "unreadable"})
			return nil
		}

		if name != "." && strings.HasPrefix(d.Name(), ".") {
			b.append(entry{Name: name, Status: "skipped", Reason: "hidden"})

			if d.IsDir() {
				return fs.SkipDir
			}

			return nil
		}

		if d.IsDir() {
			if _, err := root.Lstat(filepath.Join(name, "metadata.sqlite")); err == nil {
				b.append(entry{Name: name, Status: "skipped", Reason: "projectDirectory"})
				return fs.SkipDir
			}

			return nil
		}

		info, err := d.Info()
		if err != nil {
			b.append(entry{Name: name, Status: "failed", Reason: "unreadable"})
			return nil
		}

		b.file(name, name, root, info)

		return nil
	})
	if err != nil {
		b.append(entry{Name: base, Status: "failed", Reason: "walk"})
	}
}

func (b *intake) file(name, path string, root *os.Root, info fs.FileInfo) {
	if !info.Mode().IsRegular() || filepath.Base(name) == "owner.json" || strings.HasPrefix(filepath.Base(name), ".") {
		b.append(entry{Name: name, Status: "skipped", Reason: "excluded"})
		return
	}

	if !utf8.ValidString(name) {
		b.append(entry{Name: name, Status: "failed", Reason: "invalidName"})
		return
	}

	var (
		f   *os.File
		err error
	)
	if root == nil {
		f, err = os.Open(path)
	} else {
		f, err = root.Open(path)
	}

	if err != nil {
		b.append(entry{Name: name, Status: "failed", Reason: "unreadable"})
		return
	}

	defer func() { _ = f.Close() }()

	current, err := f.Stat()
	if err != nil || !os.SameFile(info, current) {
		b.append(entry{Name: name, Status: "failed", Reason: "changed"})
		return
	}

	b.inspect(name, "file", f)
}

func (b *intake) inspect(name, method string, f *os.File) {
	e := entry{Name: name, Status: "failed", Reason: "read"}
	defer func() { b.append(e) }()

	if _, err := f.Seek(0, 0); err != nil {
		return
	}

	sum := sha256.New()

	var head [512]byte

	n, err := io.ReadFull(io.TeeReader(f, sum), head[:])
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return
	}

	e.Type = http.DetectContentType(head[:n])

	rest, err := io.Copy(sum, f)
	if err != nil {
		return
	}

	e.Size = int64(n) + rest

	e.Digest = fmt.Sprintf("%x", sum.Sum(nil))
	if prior, ok := b.seen[e.Digest]; ok {
		e.DuplicateOf = prior
	} else {
		b.seen[e.Digest] = name
	}

	if b.owner == "" {
		e.Status, e.Reason = "ready", ""
		return
	}

	if _, err := f.Seek(0, 0); err != nil {
		return
	}

	key := fmt.Sprintf("%x", sha256.Sum256([]byte(b.key+"\x00"+name)))
	d := research.Delivery{Project: b.project, Key: key, Name: name, Method: method, Size: e.Size, Digest: e.Digest}

	e.Receipt, e.Reason = b.upload(d, f)
	if e.Receipt != nil {
		e.Status = "accepted"
	}
}

func (b *intake) upload(d research.Delivery, f *os.File) (*research.Receipt, string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	res, err := server.Upload(ctx, b.owner, d, io.LimitReader(f, d.Size+1))
	if err != nil {
		return nil, "connection"
	}

	defer func() { _ = res.Body.Close() }()

	switch res.StatusCode {
	case http.StatusOK:
		var r research.Receipt
		if json.NewDecoder(res.Body).Decode(&r) != nil || r.Delivery != d || r.Job == "" || r.Acquisition == "" || r.Version == "" || r.Source == "" {
			return nil, "invalidReceipt"
		}

		return &r, ""
	case http.StatusConflict:
		return nil, "keyReuse"
	case http.StatusRequestEntityTooLarge:
		return nil, "limit"
	case http.StatusNotFound:
		return nil, "importsDisabled"
	default:
		return nil, "refused"
	}
}
