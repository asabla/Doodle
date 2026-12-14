//go:build dev

package web

import "os"

// The dev binary runs from the repository root and rereads assets on refresh.
var assets = os.DirFS("web")
