package main

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/asabla/Doodle/contracts/v1/fake"
	"github.com/asabla/Doodle/internal/server"
)

func TestNoteAdapter(t *testing.T) {
	data, err := request([]string{"edit", "unused", "north", "n1", "1", "k"}, strings.NewReader("Mooring log"))
	if err != nil {
		t.Fatal(err)
	}

	service := fake.New()

	response, err := service.Call(data)
	if err != nil {
		t.Fatal(err)
	}

	got, failed, err := readReply(bytes.NewReader(response))
	if err != nil || failed || !bytes.Contains(got, []byte(`"revision":2`)) {
		t.Fatal(string(got), err)
	}
}

func TestRefuseInvalidReply(t *testing.T) {
	for _, input := range []string{"", `{"version":1,"kind":"saved"`, `{"version":2,"kind":"note"}`, `{"version":1,"kind":"unknown"}`, `{}{}`, `{"version":1,"kind":"saved"}`, `{"version":1,"kind":"changes","items":null}`} {
		if _, _, err := readReply(strings.NewReader(input)); err == nil {
			t.Fatal("accepted invalid reply")
		}
	}
}

func TestInputErrorsBeforeConnection(t *testing.T) {
	for _, tc := range []struct {
		args []string
		data string
	}{
		{[]string{"edit", "owner", "p", "n", "-1", "key"}, "x"},
		{[]string{"note", "owner", "p", "key"}, "\xff"},
		{[]string{"show", "owner", "p"}, ""},
		{[]string{"call", "owner"}, strings.Repeat("x", server.RequestLimit+1)},
	} {
		if _, err := request(tc.args, strings.NewReader(tc.data)); err == nil {
			t.Fatal(tc.args)
		}
	}

	if err := batch("", strings.NewReader("\n"), io.Discard); !errors.Is(err, errRejected) {
		t.Fatal(err)
	}
}
