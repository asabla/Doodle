package fake_test

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/asabla/Doodle/contracts/v1/fake"
)

func TestSession(t *testing.T) {
	data, err := os.ReadFile("../../testdata/session.json")
	if err != nil {
		t.Fatal(err)
	}

	var steps []struct {
		Name     string
		Request  json.RawMessage
		Response map[string]any
	}
	if err := json.Unmarshal(data, &steps); err != nil {
		t.Fatal(err)
	}

	if len(steps) == 0 {
		t.Fatal("empty session")
	}

	service := fake.New()
	for _, step := range steps {
		got, err := service.Call(step.Request)
		if err != nil {
			t.Fatal(err)
		}

		var decoded map[string]any
		if err := json.Unmarshal(got, &decoded); err != nil {
			t.Fatal(err)
		}

		if !reflect.DeepEqual(decoded, step.Response) {
			t.Fatalf("%s: got %s, expected %v", step.Name, got, step.Response)
		}
	}
}

func TestSessionIsolation(t *testing.T) {
	first := fake.New()
	second := fake.New()

	edit := []byte(`{"version":1,"operation":"editNote","projectId":"north","id":"n1","expectedRevision":1,"key":"test","text":"First"}`)
	if _, err := first.Call(edit); err != nil {
		t.Fatal(err)
	}

	changes, err := second.Call([]byte(`{"version":1,"operation":"changes","projectId":"north","cursor":null,"limit":1}`))
	if err != nil {
		t.Fatal(err)
	}

	var page struct{ Items []json.RawMessage }
	if err := json.Unmarshal(changes, &page); err != nil {
		t.Fatal(err)
	}

	if page.Items == nil || len(page.Items) != 0 {
		t.Fatalf("expected an empty page, got %s", changes)
	}
}
