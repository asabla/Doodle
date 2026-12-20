package research

import "time"

type SourceQuery struct {
	Project string `json:"projectId"`
	Name    string `json:"name"`
	History bool   `json:"history"`
	Limit   int    `json:"limit"`
	Cursor  string `json:"cursor"`
}

func (q SourceQuery) Valid() bool {
	return token(q.Project) && q.Limit >= 1 && q.Limit <= 100 && len(q.Name) <= 1024 && (q.Name == "" || validText(q.Name))
}

// SourceVersion is an acquisition receipt summary. It says nothing about
// whether a particular reader can open the original bytes.
type SourceVersion struct {
	Source   string    `json:"sourceId"`
	Version  string    `json:"versionId"`
	Origin   string    `json:"origin"`
	Digest   string    `json:"sha256"`
	Size     int64     `json:"size"`
	Captured time.Time `json:"capturedAt"`
	Earlier  bool      `json:"earlier"`
}

type SourcePage struct {
	ImageReader bool            `json:"imageReader,omitempty"`
	Version     int             `json:"version"`
	Project     string          `json:"projectId"`
	Total       int             `json:"total"`
	Items       []SourceVersion `json:"items"`
	Next        string          `json:"next,omitempty"`
}
