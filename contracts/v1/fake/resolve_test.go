package fake_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/asabla/Doodle/contracts/v1/fake"
)

func FuzzResolve(f *testing.F) {
	log, err := os.ReadFile("../../../testdata/north-sound/inputs/vessel-log.txt")
	if err != nil {
		f.Fatal(err)
	}

	// Derive the byte span from the source, independently of the fake and replay.
	quote := []byte("Port engine started.")

	first := bytes.Index(log, quote)
	if first < 0 || bytes.Count(log, quote) != 1 {
		f.Fatal("expected one engine entry")
	}

	last := first + len(quote)
	f.Add(first, last, true)
	f.Add(first, last, false)
	f.Add(first-1, last, true)
	f.Add(first, first, true)
	f.Add(-1, last, true)
	f.Fuzz(func(t *testing.T, start, end int, original bool) {
		code := selectorError(start, end, original, first, last)
		checkResolution(t, start, end, original, code)
	})
}

func selectorError(start, end int, original bool, first, last int) string {
	if start < 0 || end <= start || int64(end) > 9007199254740991 {
		return "invalidSelector"
	}

	if !original || start != first || end != last {
		return "notFound"
	}

	return ""
}

func checkResolution(t *testing.T, start, end int, original bool, code string) {
	t.Helper()

	version := "log-v1"
	if !original {
		version = "log-v2"
	}

	data := fmt.Appendf(nil, `{"version":1,"operation":"resolve","projectId":"north","sourceVersionId":%q,"selector":{"kind":"text","startByte":%d,"endByte":%d}}`, version, start, end)

	reply, err := fake.New().Call(data)
	if err != nil {
		t.Fatal(err)
	}

	var result struct {
		Kind      string
		Code      string
		Reference struct {
			ID              string
			SourceVersionID string
			Selector        struct{ StartByte, EndByte int }
		}
	}
	if err := json.Unmarshal(reply, &result); err != nil {
		t.Fatal(err)
	}

	if code != "" {
		if result.Kind != "error" || result.Code != code {
			t.Fatalf("expected %s for %s, got %s", code, data, reply)
		}

		return
	}

	ref := result.Reference
	if result.Kind != "resolved" || ref.ID != "r1" || ref.SourceVersionID != version || ref.Selector.StartByte != start || ref.Selector.EndByte != end {
		t.Fatalf("expected the engine entry, got %s", reply)
	}
}
