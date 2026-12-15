package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/asabla/Doodle/internal/server"
)

const recordUsage = `doodle init DIR TITLE
doodle call OWNER_FILE < request.json
doodle batch OWNER_FILE < requests.jsonl
doodle note OWNER_FILE PROJECT_ID KEY < text
doodle edit OWNER_FILE PROJECT_ID ID REVISION KEY < text
doodle show OWNER_FILE PROJECT_ID ID
doodle list|changes OWNER_FILE PROJECT_ID [CURSOR]`

var errRejected = errors.New("one or more requests failed, inspect the JSON replies")

func initProject(args []string, out io.Writer) error {
	if len(args) != 3 || args[1] == "" || args[2] == "" || !utf8.ValidString(args[2]) {
		return errors.New(recordUsage)
	}

	l := launch{path: args[1], title: args[2], restricted: true}

	project, closer, err := l.open(context.Background())
	if err != nil {
		return err
	}

	if err := closer.Close(); err != nil {
		return err
	}

	return json.NewEncoder(out).Encode(map[string]any{"version": 1, "kind": "initialized", "projectId": project.ID, "title": project.Title})
}

func recordCommand(args []string, in io.Reader, out io.Writer) error {
	if len(args) < 2 {
		return errors.New(recordUsage)
	}

	if args[0] == "batch" && len(args) == 2 {
		return batch(args[1], in, out)
	}

	data, err := request(args, in)
	if err != nil {
		return err
	}

	result, failed, err := exchange(args[1], data)
	if err != nil {
		return err
	}

	if err := json.NewEncoder(out).Encode(result); err != nil {
		return err
	}

	if failed {
		return errRejected
	}

	return nil
}

func request(args []string, in io.Reader) ([]byte, error) {
	if args[0] == "call" && len(args) == 2 {
		return input(in)
	}

	if len(args) < 3 {
		return nil, errors.New(recordUsage)
	}

	payload := map[string]any{"version": 1, "projectId": args[2]}
	switch {
	case args[0] == "note" || args[0] == "edit":
		return noteRequest(args, in, payload)
	case args[0] == "show" && len(args) == 4:
		payload["operation"], payload["id"] = "readNote", args[3]
	case (args[0] == "list" || args[0] == "changes") && len(args) <= 4:
		payload["operation"], payload["cursor"], payload["limit"] = "listNotes", nil, 100
		if args[0] == "changes" {
			payload["operation"] = "changes"
		}

		if len(args) == 4 {
			payload["cursor"] = args[3]
		}
	default:
		return nil, errors.New(recordUsage)
	}

	return json.Marshal(payload)
}

func noteRequest(args []string, in io.Reader, payload map[string]any) ([]byte, error) {
	switch {
	case args[0] == "note" && len(args) == 4:
		payload["operation"], payload["key"] = "createNote", args[3]
	case args[0] == "edit" && len(args) == 6:
		revision, err := strconv.ParseInt(args[4], 10, 64)
		if err != nil || revision < 1 {
			return nil, errors.New("expected a positive note revision")
		}

		payload["operation"], payload["id"], payload["expectedRevision"], payload["key"] = "editNote", args[3], revision, args[5]
	default:
		return nil, errors.New(recordUsage)
	}

	data, err := input(in)
	if err != nil {
		return nil, err
	}

	if !utf8.Valid(data) {
		return nil, errors.New("expected UTF-8 note text")
	}

	payload["text"] = string(data)

	return json.Marshal(payload)
}

func input(in io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(in, server.RequestLimit+1))
	if err != nil {
		return nil, errors.New("could not read input")
	}

	if len(data) > server.RequestLimit {
		return nil, errors.New("request exceeds 64 KiB")
	}

	return data, nil
}

// Each item reads the current owner file. A retry uses the caller's original
// key and project ID, even after the owner restarts on a different port.
func exchange(owner string, data []byte) (json.RawMessage, bool, error) {
	if len(data) > server.RequestLimit {
		return nil, false, errors.New("encoded request exceeds 64 KiB")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := server.Call(ctx, owner, data)
	if err != nil {
		return nil, false, errors.New("cannot reach owner, check the active owner file before retrying")
	}

	defer func() { _ = res.Body.Close() }()

	if res.StatusCode == http.StatusNotFound {
		return nil, false, errors.New("records unavailable, start doodle serve with --records")
	}

	if res.StatusCode != http.StatusOK {
		return nil, false, errors.New("owner refused or could not complete the request")
	}

	return readReply(res.Body)
}

type replyHeader struct {
	Version int
	Kind    string
	Code    string
	Note    *struct {
		ID           string
		ProjectID    string
		Revision     int64
		Text         string
		ReferenceIDs []string
	}
	Items      []json.RawMessage
	Operations []string
}

func (h replyHeader) complete() bool {
	switch h.Kind {
	case "error":
		return h.Code != ""
	case "capabilities":
		return h.Operations != nil
	case "notes", "changes":
		return h.Items != nil
	case "saved", "note":
		n := h.Note
		return n != nil && n.ID != "" && n.ProjectID != "" && n.Revision > 0 && n.Text != "" && n.ReferenceIDs != nil
	}

	return false
}

func readReply(body io.Reader) (json.RawMessage, bool, error) {
	// At most 100 records of 64 KiB with room for JSON escaping.
	const maxReply = 40 << 20

	data, err := io.ReadAll(io.LimitReader(body, maxReply+1))

	var header replyHeader
	if err != nil || len(data) > maxReply || json.Unmarshal(data, &header) != nil || header.Version != 1 || !header.complete() {
		return nil, false, errors.New("incomplete or invalid owner reply")
	}

	return data, header.Kind == "error", nil
}

type item struct {
	Version  int             `json:"version"`
	ID       int             `json:"itemId"`
	Response json.RawMessage `json:"response"`
}

func batch(owner string, in io.Reader, out io.Writer) error {
	reader := bufio.NewReaderSize(in, server.RequestLimit+2)
	encoder := json.NewEncoder(out)

	var outcome error

	for n := 1; ; n++ {
		data, err := line(reader)
		if errors.Is(err, io.EOF) {
			return outcome
		}

		if err != nil {
			return fmt.Errorf("cannot read item %d", n)
		}

		var result json.RawMessage

		failed := true

		if len(data) == 0 || len(data) > server.RequestLimit {
			result = json.RawMessage(`{"version":1,"kind":"error","code":"invalidRequest","currentRevision":null}`)
		} else {
			result, failed, err = exchange(owner, data)
			if err != nil {
				return fmt.Errorf("item %d: %w", n, err)
			}
		}

		if err := encoder.Encode(item{Version: 1, ID: n, Response: result}); err != nil {
			return err
		}

		if failed {
			outcome = errRejected
		}
	}
}

// Discard an oversized line as one item. Never execute its suffix as a command.
func line(reader *bufio.Reader) ([]byte, error) {
	data, err := reader.ReadSlice('\n')
	if errors.Is(err, bufio.ErrBufferFull) {
		for errors.Is(err, bufio.ErrBufferFull) {
			_, err = reader.ReadSlice('\n')
		}

		if err != nil && !errors.Is(err, io.EOF) {
			return nil, err
		}

		return nil, nil
	}

	if errors.Is(err, io.EOF) && len(data) > 0 {
		err = nil
	}

	return bytes.TrimSuffix(bytes.TrimSuffix(data, []byte("\n")), []byte("\r")), err
}
