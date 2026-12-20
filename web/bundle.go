//go:build !dev

package web

import "embed"

//go:embed index.html app.js questions.js question-filters.js canvas.js ink.js canvas-reader.js places.js connections.js relationships.js backlinks.js board.js canvas.css reader.js library.js source-list.js image-view.js search-file.js passage-picker.js status.js style.css
var assets embed.FS
