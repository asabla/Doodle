# Fast paths never install tools. Go owns dependency and build caching.
.DEFAULT_GOAL := help
export GOTOOLCHAIN := local
export CGO_ENABLED := 0

PORT ?= 0
PKG ?= ./...
LINT := .tools/golangci-lint-2.16.0

.PHONY: help setup dev build test web check verify lint fmt vet race smoke bench

help:
	@printf '%s\n' \
	  'make dev       Start a local server. Refresh after browser file edits.' \
	  'make build     Embed the web client in bin/doodle.' \
	  'make test      Run Go tests. Limit scope with PKG=./internal/server.' \
	  'make setup     Install pinned checks for this checkout.' \
	  'make web       Check browser types and run web tests.' \
	  'make check     Run Go and web tests plus type checks.' \
	  'make bench     Time clean and incremental builds in a temporary copy.' \
	  'make fmt       Format Go source and imports.' \
	  'make -j4 verify  Run all checks, including race and binary smoke tests.'

setup: $(LINT)
	npm ci --ignore-scripts --no-audit --no-fund

$(LINT):
	sh tools/install-lint.sh "$@"

dev:
	go run -tags dev ./cmd/doodle serve --port $(PORT)

build:
	go build -buildvcs=false -o bin/doodle ./cmd/doodle

test:
	go test $(PKG)

.PHONY: corpus
corpus:
	node --test testdata/north-sound/build.test.mjs

verify: corpus

web:
	@test -x node_modules/.bin/tsc || { echo 'Run make setup first.'; exit 1; }
	node_modules/.bin/tsc --noEmit
	node --test web/*.test.js

check: test web

fmt:
	$(LINT) fmt ./...

lint:
	$(LINT) fmt --diff ./...
	$(LINT) run ./...

vet:
	go vet ./...

race:
	CGO_ENABLED=1 go test -race ./...

smoke: build
	node --test tools/smoke.test.mjs

bench:
	@node tools/build-times.mjs

verify: check vet lint race smoke
