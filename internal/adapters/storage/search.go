package storage

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"index/suffixarray"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/asabla/Doodle/internal/app/extract"
	"github.com/asabla/Doodle/internal/app/research"
)

// Index lives for one open project. No second database or unencrypted
// on-disk cache is required, and source reads do not depend on rebuilding it.
type Index struct {
	p     *Project
	mu    sync.Mutex
	key   string
	cache map[research.MatchLocation]document
}

type document struct {
	text  string
	index *suffixarray.Index
}

type indexEntry struct {
	research.MatchLocation
	origin     string
	text       string
	size       int64
	historical bool
}

func (p *Project) Index() *Index { return &Index{p: p, key: rand.Text()} }

// Fetch one consistent inventory. Release SQLite before opening verified
// source bytes, so readers and writers can still use the project.
func (p *Project) inventory(ctx context.Context, id string) ([]indexEntry, error) {
	p.lifetime.RLock()
	defer p.lifetime.RUnlock()

	if err := scope(p.db, id); err != nil {
		return nil, err
	}

	rows, err := p.db.QueryContext(ctx, `
 SELECT id,kind,revision,CASE WHEN length(CAST(body AS BLOB))<=1048576 THEN body ELSE '' END,'','',length(CAST(body AS BLOB)),0,'' FROM research_records
 WHERE archived=0 AND kind IN ('source','note','question')
 UNION ALL
 SELECT r.id,r.kind,r.revision,'',COALESCE(a.id,''),COALESCE(a.digest,''),COALESCE(a.size,-1),
 row_number() OVER (PARTITION BY r.id ORDER BY a.sequence DESC)-1,
 CASE WHEN length(CAST(a.origin AS BLOB))<=1024 THEN a.origin ELSE '' END
 FROM research_records r LEFT JOIN asset_versions a ON r.id=a.source_id AND a.acquisition IS NOT NULL
 WHERE r.archived=0 AND r.kind='source'
 ORDER BY 1,8,5`)
	if err != nil {
		return nil, err
	}

	defer func() { _ = rows.Close() }()

	var entries []indexEntry

	for rows.Next() {
		var (
			c    indexEntry
			rank int
		)
		if err := rows.Scan(&c.ID, &c.Kind, &c.Revision, &c.text, &c.Version, &c.Digest, &c.size, &rank, &c.origin); err != nil {
			return nil, err
		}

		c.historical = rank > 0
		entries = append(entries, c)
	}

	return entries, rows.Err()
}

func (i *Index) Search(ctx context.Context, q research.Search) (research.Results, error) {
	if !q.Valid() {
		return research.Results{}, research.ErrInvalid
	}

	i.mu.Lock()
	defer i.mu.Unlock()

	entries, err := i.p.inventory(ctx, q.Project)
	if err != nil {
		return research.Results{}, err
	}

	if q.Rebuild {
		i.cache = nil
	}

	result, stamp, err := i.collect(ctx, q, entries)
	if err != nil {
		return research.Results{}, err
	}

	return i.page(result, stamp, q)
}

func (i *Index) collect(ctx context.Context, q research.Search, entries []indexEntry) (research.Results, []byte, error) {
	result := research.Results{Version: 1, Project: q.Project, Matches: []research.Hit{}, Gaps: []research.Gap{}}
	mac := hmac.New(sha256.New, []byte(i.key))

	encoder := json.NewEncoder(mac)
	if err := encoder.Encode([]any{q.Project, q.Phrase, q.Kind, q.History}); err != nil {
		return result, nil, err
	}

	next := make(map[research.MatchLocation]document)
	remaining := int64(32 << 20)

	for _, c := range entries {
		if err := ctx.Err(); err != nil {
			return result, nil, err
		}

		if c.historical && !q.History || q.Kind != "" && c.Kind != q.Kind {
			continue
		}

		doc, reason := i.load(ctx, q.Project, c, remaining)
		if err := encoder.Encode([]any{c.MatchLocation, reason}); err != nil {
			return result, nil, err
		}

		if reason != "" {
			result.Incomplete++
			if len(result.Gaps) < 100 {
				result.Gaps = append(result.Gaps, research.Gap{MatchLocation: c.MatchLocation, Reason: reason})
			}

			continue
		}

		remaining -= c.size
		next[c.MatchLocation] = doc

		result.Indexed++

		if len(doc.index.Lookup([]byte(q.Phrase), 1)) != 0 {
			hit := c.Locate(doc.text, q.Phrase)
			hit.Origin = c.origin
			result.Matches = append(result.Matches, hit)
		}
	}

	if err := ctx.Err(); err != nil {
		return result, nil, err
	}

	i.cache = next

	return result, mac.Sum(nil), nil
}

func (i *Index) load(ctx context.Context, id string, c indexEntry, remaining int64) (document, string) {
	if c.size < 0 {
		return document{}, "pending"
	}

	if c.size > extract.MaxInput || c.size > remaining {
		return document{}, "limit"
	}

	if cached, ok := i.cache[c.MatchLocation]; ok {
		return cached, ""
	}

	text := c.text
	if c.Version != "" {
		version := research.Ref{Project: id, ID: c.Version}

		result, err := i.p.readText(ctx, Asset{Size: c.size, Version: version})
		switch {
		case errors.Is(err, extract.ErrUnsupported):
			return document{}, "unsupported"
		case errors.Is(err, extract.ErrLimit):
			return document{}, "limit"
		case err != nil:
			return document{}, "failed"
		}

		text = result.Text
	}

	return document{text: text, index: suffixarray.New([]byte(text))}, ""
}

func (i *Index) page(result research.Results, stamp []byte, q research.Search) (research.Results, error) {
	// Inventory order is stable by record, version rank, and version ID.
	sort.SliceStable(result.Matches, func(a, b int) bool { return result.Matches[a].Count > result.Matches[b].Count })
	result.Total = len(result.Matches)

	start, err := i.pageStart(stamp, q.Cursor)
	if err != nil || start > 0 && start >= result.Total {
		return research.Results{}, research.ErrCursor
	}

	end := min(start+q.Limit, result.Total)
	if end < result.Total {
		result.Next = i.cursor(stamp, end)
	}

	result.Matches = result.Matches[start:end]

	return result, nil
}

func (i *Index) cursor(stamp []byte, n int) string {
	pos := strconv.Itoa(n)
	mac := hmac.New(sha256.New, []byte(i.key))
	_, _ = mac.Write(stamp)
	_, _ = mac.Write([]byte(pos))

	return pos + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (i *Index) pageStart(stamp []byte, cursor string) (int, error) {
	if cursor == "" {
		return 0, nil
	}

	pos, _, ok := strings.Cut(cursor, ".")

	n, err := strconv.Atoi(pos)
	if !ok || err != nil || n < 1 || !hmac.Equal([]byte(cursor), []byte(i.cursor(stamp, n))) {
		return 0, research.ErrCursor
	}

	return n, nil
}
