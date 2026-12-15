package research

import (
	"context"
	"encoding/hex"
	"strings"
	"time"
)

// Delivery carries a display name only. The receiver never opens a client path.
type Delivery struct {
	Project string `json:"projectId"`
	Key     string `json:"key"`
	Name    string `json:"name"`
	Method  string `json:"method"`
	Size    int64  `json:"size"`
	Digest  string `json:"sha256"`
}

func (d Delivery) Validate() error {
	if !token(d.Project) || !token(d.Key) || !validText(d.Name) || len(d.Name) > 1024 || d.Size < 0 {
		return ErrInvalid
	}

	if d.Method != "file" && d.Method != "stdin" {
		return ErrInvalid
	}

	for _, part := range strings.Split(d.Name, "/") {
		if part == "" || part == ".." || part == "." {
			return ErrInvalid
		}
	}

	_, err := hex.DecodeString(d.Digest)
	if err != nil || len(d.Digest) != 64 || strings.ToLower(d.Digest) != d.Digest {
		return ErrInvalid
	}

	return nil
}

type Receipt struct {
	Delivery
	Job         string    `json:"jobId"`
	Source      string    `json:"sourceId"`
	Version     string    `json:"versionId"`
	Acquisition string    `json:"acquisitionId"`
	Captured    time.Time `json:"capturedAt"`
	Duplicate   bool      `json:"duplicate"`
}

// Publish runs after the transfer and a second check of the owner's grant.
type Publish func(context.Context, time.Time) (Receipt, error)
