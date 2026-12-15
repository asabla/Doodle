//go:build !dev

package web

import "embed"

//go:embed index.html app.js reader.js library.js status.js style.css
var assets embed.FS
