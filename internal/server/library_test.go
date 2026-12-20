package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/app/research"
)

type revokedSearch struct{ revoke func() }

func (s revokedSearch) ReadImage(context.Context, research.ImageLocator) (research.ImageView, error) {
	s.revoke()
	return research.ImageView{Pixels: []byte("private")}, nil
}

func (s revokedSearch) Sources(context.Context, research.SourceQuery) (research.SourcePage, error) {
	s.revoke()
	return research.SourcePage{Project: "private"}, nil
}

func (s revokedSearch) Search(context.Context, research.Search) (research.Results, error) {
	s.revoke()
	return research.Results{Project: "private"}, nil
}

func (s revokedSearch) Passage(context.Context, research.TextLocator) (research.Passage, error) {
	s.revoke()
	return research.Passage{Quote: "private"}, nil
}

func TestRevocationDuringLibraryRead(t *testing.T) {
	for path, body := range map[string]string{
		imagePath:   `{"projectId":"north","version":1,"id":"s","versionId":"v","sha256":"` + strings.Repeat("a", 64) + `"}`,
		sourcesPath: `{"projectId":"north","name":"","history":false,"limit":10,"cursor":""}`,
		searchPath:  `{"projectId":"north","phrase":"text","kind":"","limit":5,"history":false,"cursor":"","rebuild":false}`,
		passagePath: `{"projectId":"north","version":1,"id":"s","versionId":"v","sha256":"` + strings.Repeat("a", 64) + `","startByte":1,"endByte":2}`,
	} {
		a := &access{now: time.Now, project: Project{ID: "north"}}
		revoked := false
		a.project.Search = revokedSearch{func() { a.revoke(); revoked = true }}
		a.project.Images = revokedSearch{func() { a.revoke(); revoked = true }}
		app := handler(local, "dev", a)

		code, token := requestCode(t, app)
		if !a.authorize(code, readLibrary) {
			t.Fatal("approval failed")
		}

		r := httptest.NewRequest(http.MethodPost, "http://"+local+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Origin", "http://"+local)

		w := httptest.NewRecorder()
		a.browserLibrary(w, r)

		if !revoked || w.Code != http.StatusForbidden || w.Body.Len() != 0 {
			t.Errorf("%s returned %d after revocation", path, w.Code)
		}
	}
}
