# Fast paths never install tools. Go owns dependency and build caching.
.DEFAULT_GOAL := help
export GOTOOLCHAIN := local
export CGO_ENABLED := 0

PORT ?= 0
PKG ?= ./...
LINT := .tools/golangci-lint-2.16.0
GITLEAKS := .tools/gitleaks-8.30.1

.PHONY: help setup setup-go dev build test web check check-go verify lint fmt vet race smoke bench

help:
	@printf '%s\n' \
	  'make dev       Start a local server. Refresh after browser file edits.' \
	  'make build     Embed the web client in bin/doodle.' \
	  'make test      Run Go tests. Limit scope with PKG=./internal/server.' \
	  'make setup-storage  Cache the Go modules for offline builds.' \
	  'make setup-go  Install the pinned Go checks without npm.' \
	  'make -j3 check-go PKG=./internal/server  Test, vet and lint one package.' \
	  'make setup     Install pinned checks for this checkout.' \
	  'make web       Check browser types and run unit tests.' \
	  'make -j4 check-web  Run all web checks, including Chrome.' \
	  'make check     Run Go and web tests plus type checks.' \
	  'make regression  Run Go regressions, fuzz seeds and the offline corpus.' \
	  'make fuzz      Explore source version and passage boundaries.' \
	  'make bench     Time clean and incremental builds in a temporary copy.' \
	  'make fmt       Format Go source and imports.' \
	  'make -j4 verify  Run all checks, including race and binary smoke tests.'

.PHONY: setup-web setup-integration setup-storage
setup: setup-go setup-integration
setup-integration: setup-storage setup-web $(GITLEAKS)
setup-web:
	npm ci --ignore-scripts --no-audit --no-fund

$(GITLEAKS):
	sh tools/install-gitleaks.sh "$@"

.PHONY: integrity audit release-check
integrity:
	node --test tools/integrity.test.mjs
	node tools/integrity.mjs
	node tools/secrets.mjs $(GITLEAKS)

# These are network operations. Keep fresh advisories outside offline checks.
audit:
	npm audit --audit-level=low
	go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...

release-check: verify audit

setup-go: setup-storage $(LINT)

setup-storage:
	go mod download
	go mod verify

$(LINT):
	sh tools/install-lint.sh "$@"

build dev: export GOPROXY := off

dev:
	go run -tags dev ./cmd/doodle serve --port $(PORT)

build:
	go build -buildvcs=false -o bin/doodle ./cmd/doodle

.PHONY: contracts generate-client
CONTRACT_TSC := $(firstword $(wildcard node_modules/typescript-native/bin/tsc node_modules/typescript/bin/tsc))

generate-client:
	node contracts/generate.mjs --write

contracts:
	node contracts/generate.mjs
	@test -n "$(CONTRACT_TSC)" || { echo 'Run make setup first.'; exit 1; }
	node $(CONTRACT_TSC) -p contracts/tsconfig.json
	go test ./contracts/...
	node --test contracts/conformance.test.mjs

test:
	go test $(PKG)

.PHONY: corpus
corpus:
	node --test testdata/north-sound/build.test.mjs

.PHONY: regression compatibility fuzz
regression: override PKG := ./...
regression: test corpus
compatibility: contracts corpus

FUZZTIME ?= 60s
fuzz:
	go test -run='^$$' -fuzz='^FuzzResolve$$' -fuzztime=$(FUZZTIME) -parallel=2 ./contracts/v1/fake

web:
	@test -f node_modules/typescript-native/bin/tsc || { echo 'Run make setup first.'; exit 1; }
	node node_modules/typescript-native/bin/tsc --noEmit
	node --test 'web/**/*.test.js'

.PHONY: check-web web-lint web-format web-markup web-css web-browser
check-web: web web-lint web-format web-markup web-css web-browser
web-lint:
	node_modules/.bin/eslint 'web/**/*.{js,ts}' --max-warnings=0
web-format:
	node_modules/.bin/prettier --check 'web/**/*.{js,ts,html,css}'
web-markup:
	node_modules/.bin/html-validate 'web/**/*.html'
web-css:
	node_modules/.bin/stylelint 'web/**/*.css'
web-browser:
	node --test tools/connection.test.mjs

check: test web

check-go: test vet lint

fmt:
	$(LINT) fmt $(PKG)

lint:
	@test -x $(LINT) || { echo 'Run make setup-go first.' >&2; exit 1; }
	$(LINT) fmt --diff $(PKG)
	$(LINT) run $(PKG)

vet:
	go vet $(PKG)

race:
	CGO_ENABLED=1 go test -race $(PKG)

.PHONY: boundaries
boundaries:
	go test -count=1 ./tools/boundary
	node --test tools/boundaries.test.mjs tools/workspace.test.mjs
	node tools/boundaries.mjs

smoke: build
	node --test tools/smoke.test.mjs
	node --test tools/project.test.mjs

bench:
	@node tools/build-times.mjs

.PHONY: verify-go verify-web verify-integration check-ci ci-clean
# A local package selection must never narrow the merge checks.
verify-go: override PKG := ./...
verify-go: check-go race
verify-web: check-web
verify-integration: integrity check-ci contracts corpus boundaries smoke library-browser installed-browser

.PHONY: installed-browser library-browser
installed-browser: build
	node --test tools/installed.test.mjs
	node --test tools/offline.test.mjs

library-browser: build
	node --test --test-concurrency=1 tools/library.test.mjs tools/canvas.test.mjs tools/questions.test.mjs

verify: verify-go verify-web verify-integration

check-ci:
	node --test tools/verification.test.mjs

# Local verification must also work in a checkout with uncommitted edits.
ci-clean:
	@changes=$$(git status --porcelain --untracked-files=all) || exit 1; \
	if test -n "$$changes"; then \
	  echo "Verification changed the checkout:"; printf '%s\n' "$$changes"; exit 1; \
	fi
