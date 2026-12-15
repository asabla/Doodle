package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/asabla/Doodle/internal/adapters/storage"
)

func testAPI(t *testing.T) *access {
	t.Helper()

	p, err := storage.Temporary("North Sound")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		if err := p.Close(); err != nil {
			t.Error(err)
		}
	})

	info, err := p.Inspect(t.Context())
	if err != nil {
		t.Fatal(err)
	}

	project := Project{ID: info.ID, Records: p}

	return &access{project: project, now: time.Now, api: newRecords(project)}
}

func invoke(t *testing.T, api recordsAPI, fields reply) reply {
	t.Helper()

	fields["version"] = 1
	fields["projectId"] = api.project

	body, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}

	result, err := api.call(t.Context(), body, true, time.Now())
	if err != nil {
		t.Fatal(err)
	}

	return result
}

func TestNotesAndRevisionChecks(t *testing.T) {
	a := testAPI(t)
	create := reply{"operation": "createNote", "key": "a", "text": "Clock log"}
	first := invoke(t, a.api, create)
	id := first["note"].(reply)["id"]
	edit := reply{"operation": "editNote", "key": "b", "text": "Corrected", "id": id, "expectedRevision": 1}

	second := invoke(t, a.api, edit)
	if second["note"].(reply)["revision"] != int64(2) {
		t.Fatal(second)
	}

	if !reflect.DeepEqual(invoke(t, a.api, create), first) || !reflect.DeepEqual(invoke(t, a.api, edit), second) {
		t.Fatal("lost original receipt")
	}

	edit["text"] = "Changed"
	if response := invoke(t, a.api, edit); response["code"] != "keyReuse" {
		t.Fatal(response)
	}

	edit["key"] = "c"
	if response := invoke(t, a.api, edit); response["code"] != "conflict" || response["currentRevision"] != int64(2) {
		t.Fatal(response)
	}

	if response := invoke(t, a.api, reply{"operation": "readNote", "id": id}); !reflect.DeepEqual(response["note"], second["note"]) {
		t.Fatal(response)
	}

	page := invoke(t, a.api, reply{"operation": "listNotes", "limit": 1, "cursor": nil})
	if page["next"] != nil || !reflect.DeepEqual(page["items"], []reply{second["note"].(reply)}) {
		t.Fatal(page)
	}
}

func TestResumeAfterConcurrentWrites(t *testing.T) {
	a := testAPI(t)
	invoke(t, a.api, reply{"operation": "createNote", "key": "initial", "text": "First"})

	query := reply{"operation": "changes", "limit": 3, "cursor": nil}
	first := invoke(t, a.api, query)
	cursor := first["items"].([]reply)[0]["id"]

	var wg sync.WaitGroup
	for i := range 10 {
		wg.Go(func() {
			request := fmt.Sprintf(`{"version":1,"operation":"createNote","projectId":%q,"text":"Next","key":"k%d"}`, a.project.ID, i)

			result, err := a.api.call(t.Context(), []byte(request), true, time.Now())
			if err != nil || result["kind"] != "saved" {
				t.Error(result, err)
			}
		})
	}

	wg.Wait()

	query["cursor"] = cursor
	sequence := int64(1)

	for query["cursor"] != nil {
		result := invoke(t, a.api, query)
		for _, event := range result["items"].([]reply) {
			sequence++
			if event["sequence"] != sequence {
				t.Fatal("skipped or repeated event")
			}
		}

		query["cursor"] = result["next"]
	}

	if sequence != 11 {
		t.Fatalf("ended on %d", sequence)
	}

	query["cursor"] = cursor
	for _, other := range []recordsAPI{newRecords(a.project), testAPI(t).api} {
		if got := invoke(t, other, query); got["code"] != "cursorExpired" {
			t.Fatal(got)
		}
	}

	query["operation"] = "listNotes"
	if got := invoke(t, a.api, query); got["code"] != "cursorExpired" {
		t.Fatal(got)
	}
}

func TestBrowserScope(t *testing.T) {
	a := testAPI(t)
	app := handler(local, "dev", a)
	code, token := requestCode(t, app)
	request := func(input string, want int) string {
		t.Helper()

		r := httptest.NewRequest("POST", "http://"+local+"/api/v1", strings.NewReader(input))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Origin", "http://"+local)
		r.Header.Set("Content-Type", "application/json")

		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)

		if w.Code != want {
			t.Fatalf("status %d, want %d", w.Code, want)
		}

		return w.Body.String()
	}
	discover := `{"version":1,"operation":"discover"}`

	if !a.approve(code) {
		t.Fatal("metadata approval")
	}

	request(discover, http.StatusForbidden)

	code, token = requestCode(t, app)
	if !a.authorize(code, readRecords) {
		t.Fatal("records approval")
	}

	if body := request(discover, 200); !strings.Contains(body, "listNotes") || strings.Contains(body, "editNote") {
		t.Fatal(body)
	}

	create := fmt.Sprintf(`{"version":1,"operation":"createNote","projectId":%q,"key":"k","text":"private"}`, a.project.ID)
	if body := request(create, 200); !strings.Contains(body, "unsupportedOperation") {
		t.Fatal(body)
	}

	request(strings.Repeat("x", RequestLimit+1), 413)
	a.revoke()
	request(discover, 403)
}

func TestClosedMessages(t *testing.T) {
	api := testAPI(t).api
	for input, want := range map[string]string{
		`{"version":1,"operation":"discover","operation":"discover"}`:                                                                     "invalidRequest",
		`{"version":1,"operation":"discover","extra":1}`:                                                                                  "invalidRequest",
		`{"Version":1,"operation":"discover"}`:                                                                                            "invalidRequest",
		`{"version":2,"operation":"discover"}`:                                                                                            "unsupportedVersion",
		`{"version":1,"operation":"changes","projectId":"another","limit":5,"cursor":null}`:                                               "notFound",
		`{"version":1,"operation":"changes","projectId":"another","limit":5}`:                                                             "invalidRequest",
		`{"version":1,"operation":"editNote","projectId":"north","id":"n","expectedRevision":9007199254740992,"key":"k","text":"secret"}`: "invalidRequest",
	} {
		got, err := api.call(t.Context(), []byte(input), true, time.Now())
		if err != nil || !reflect.DeepEqual(got, failure(want)) {
			t.Fatal(got, err)
		}
	}
}

func TestOwnerRevokedBeforeDispatch(t *testing.T) {
	a := testAPI(t)
	c := &control{key: credential{Address: local, Token: "fresh"}, until: time.Now().Add(time.Hour)}
	app := c.handler(a)

	for _, tc := range []struct {
		token string
		want  int
	}{{"expired", 403}, {"fresh", 200}} {
		r := httptest.NewRequestWithContext(context.Background(), "POST", "https://"+local+"/api/v1", strings.NewReader(`{"version":1,"operation":"discover"}`))
		r.Header.Set("Authorization", "Bearer "+tc.token)
		r.Header.Set("Content-Type", "application/json")

		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)

		if w.Code != tc.want {
			t.Fatal(w.Code)
		}
	}
}

func TestPreserveUnicode(t *testing.T) {
	for _, s := range []string{`"\ud801"`, `"\udfff"`, `"\ud801x\udfff"`, `"\ud801\n\udfff"`} {
		if validUnicode([]byte(s)) {
			t.Fatal("unpaired surrogate accepted")
		}
	}

	for _, s := range []string{`"\ud801\udfff"`, `"\\ud801"`, `"ö"`} {
		if !validUnicode([]byte(s)) {
			t.Fatal("valid text rejected")
		}
	}
}
