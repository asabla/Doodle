package research

import (
	"encoding/hex"
	"strings"
	"time"
)

// TextLocator identifies an immutable acquisition. Byte offsets are half-open.
type TextLocator struct {
	Version  int    `json:"version"`
	Project  string `json:"projectId"`
	ID       string `json:"id"`
	Original string `json:"versionId"`
	Digest   string `json:"sha256"`
	Start    int64  `json:"startByte"`
	End      int64  `json:"endByte"`
}

func (l TextLocator) Valid() bool {
	_, err := hex.DecodeString(l.Digest)

	return l.Version == 1 && token(l.Project) && token(l.ID) && token(l.Original) &&
		l.Start >= 0 && l.End > l.Start && len(l.Digest) == 64 && err == nil && strings.ToLower(l.Digest) == l.Digest
}

type Passage struct {
	Locator       TextLocator `json:"locator"`
	Origin        string      `json:"origin"`
	Captured      time.Time   `json:"capturedAt"`
	Parser        string      `json:"parser"`
	ParserVersion string      `json:"parserVersion"`
	Before        string      `json:"before"`
	Quote         string      `json:"quote"`
	After         string      `json:"after"`
}
