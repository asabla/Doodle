package boundary

import (
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"strconv"
	"strings"
	"testing"
)

const module = "github.com/asabla/Doodle/"

func within(name, root string) bool {
	return name == root || strings.HasPrefix(name, root+"/")
}

func valuePackage(name string) bool {
	switch name {
	case "bytes", "cmp", "encoding/hex", "errors", "fmt", "math", "regexp", "slices", "sort", "strconv", "strings", "unicode", "unicode/utf8":
		return true
	}

	return false
}

func applicationPackage(name string) bool {
	switch name {
	case "context", "io", "time":
		return true
	}

	return valuePackage(name)
}

func allowed(from, target string) bool {
	if within(target, module+"internal/testkit") {
		return false
	}

	local := strings.TrimPrefix(target, module)
	domain := within(local, "internal/domain")

	switch {
	case within(from, "internal/domain"):
		return domain || valuePackage(target)
	case within(from, "internal/app"):
		return domain || within(local, "internal/app") || applicationPackage(target)
	case within(from, "contracts"):
		return !strings.HasPrefix(target, module) || within(local, "contracts")
	case within(from, "internal/server"), within(from, "internal/cli"), within(from, "internal/harness"):
		// Bootstrap exception until cmd/doodle wires the asset routes itself.
		return from == "internal/server" && local == "web" || clientImport(from, target)
	case within(from, "internal/adapters"):
		return driverImport(from, target)
	case within(from, "web"):
		return !strings.HasPrefix(target, module) || within(local, "web")
	default:
		return true
	}
}

func clientImport(from, target string) bool {
	if !strings.HasPrefix(target, module) {
		return !strings.Contains(strings.Split(target, "/")[0], ".") && !within(target, "database")
	}

	local := strings.TrimPrefix(target, module)
	root := strings.Join(strings.Split(from, "/")[:2], "/")

	return within(local, root) || within(local, "contracts") || within(local, "internal/app")
}

func driverImport(from, target string) bool {
	if !strings.HasPrefix(target, module) {
		return true
	}

	local := strings.TrimPrefix(target, module)
	parts := strings.Split(from, "/")

	return within(local, "internal/domain") || within(local, "internal/app") ||
		len(parts) >= 3 && within(local, strings.Join(parts[:3], "/"))
}

func TestImports(t *testing.T) {
	// Parse files directly so platform and development build tags cannot hide an edge.
	root := os.DirFS("../..")

	err := fs.WalkDir(root, ".", func(file string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if d.IsDir() && file != "." && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules" || d.Name() == "testdata" || d.Name() == "vendor") {
			return fs.SkipDir
		}

		if !strings.HasSuffix(file, ".go") || strings.HasSuffix(file, "_test.go") {
			return nil
		}

		return checkFile(t, root, file)
	})
	if err != nil {
		t.Fatal(err)
	}
}

func checkFile(t *testing.T, root fs.FS, file string) error {
	t.Helper()

	src, err := fs.ReadFile(root, file)
	if err != nil {
		return err
	}

	positions := token.NewFileSet()

	parsed, err := parser.ParseFile(positions, file, src, parser.ImportsOnly)
	if err != nil {
		return err
	}

	for _, item := range parsed.Imports {
		target, err := strconv.Unquote(item.Path.Value)
		if err != nil {
			return err
		}

		if !allowed(path.Dir(file), target) {
			t.Errorf("%s: forbidden import %q", positions.Position(item.Pos()), target)
		}
	}

	return nil
}

func TestForbiddenImports(t *testing.T) {
	for _, example := range [][2]string{
		{"cmd/doodle", module + "internal/testkit"},
		{"internal/domain", "os"},
		{"internal/domain/notes", "time"},
		{"internal/app", "database/sql"},
		{"internal/app/jobs", "example.org/provider"},
		{"internal/app", module + "internal/domainextra"},
		{"internal/app", module + "web"},
		{"internal/adapters/parser", module + "internal/cli"},
		{"internal/server", module + "internal/adapters/sqlite"},
		{"internal/harness", module + "internal/server"},
		{"contracts/v1", module + "internal/app"},
	} {
		if allowed(example[0], example[1]) {
			t.Errorf("accepted %v", example)
		}
	}
}
