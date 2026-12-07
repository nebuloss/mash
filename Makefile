# mash: build and check.
#
#   make check   formatting, vet, tests, page script syntax
#   make build   dist/mash, with the version stamped in
#   make clean
#
# GO resolves the toolchain go.mod asks for, so an older system go works.

GO      ?= $(shell go env GOROOT)/bin/go
GOFMT   ?= $(shell go env GOROOT)/bin/gofmt
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

export CGO_ENABLED := 0

.PHONY: check build clean

check:
	@unformatted="$$($(GOFMT) -l .)"; if [ -n "$$unformatted" ]; then echo "gofmt needed:"; echo "$$unformatted"; exit 1; fi
	$(GO) vet ./...
	$(GO) test ./...
	@if command -v node >/dev/null; then for f in internal/web/static/*.js; do node --check "$$f" || exit 1; done; else echo "node not found: page scripts not checked"; fi

build:
	@mkdir -p dist
	$(GO) build -trimpath -buildvcs=false -ldflags "$(LDFLAGS)" -o dist/mash .
	@./dist/mash version

clean:
	rm -rf dist
