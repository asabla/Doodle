package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestQuestionGrantDuringUpload(t *testing.T) {
	a := testAPI(t)

	data := `{"version":1,"operation":"create","projectId":"` + a.project.ID + `","key":"first","text":"Which clock?"}`
	for _, scope := range []permission{metadataOnly, readRecords, readLibrary, editCanvas, promoteLinks, manageLinks, manageQuestions} {
		a.active = grant{scope: scope, token: "tab", until: time.Now().Add(time.Minute)}

		body := revokedBody{reader: strings.NewReader(data), revoke: func() {}}
		if scope == manageQuestions {
			body.revoke = a.revoke
		}

		req := httptest.NewRequest(http.MethodPost, "http://"+local+questionPath, body)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "http://"+local)
		req.Header.Set("Authorization", "Bearer tab")

		w := httptest.NewRecorder()
		a.browserQuestions(w, req)

		if w.Code != http.StatusForbidden || w.Body.Len() != 0 {
			t.Fatal(scope, w.Code)
		}
	}

	rows, err := a.project.Records.Changes(t.Context(), a.project.ID, 0, 10)
	if err != nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}
}
