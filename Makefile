# mash: build and check.
#
#   make check      formatting, vet, Go tests, and tsc over the page
#   make build      dist/mash with the page compiled in, version stamped
#   make web        only the page: web/ compiled by Vite into internal/web/dist
#   make typecheck  tsc over web/ (Vite strips types without checking them)
#   make clean
#
# GO resolves the toolchain go.mod asks for, so an older system go works.

GO      ?= $(shell go env GOROOT)/bin/go
GOFMT   ?= $(shell go env GOROOT)/bin/gofmt
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

export CGO_ENABLED := 0

.PHONY: check build web web-deps typecheck clean

# The page is TypeScript in web/, built by Vite and embedded from
# internal/web/dist, which git holds empty. npm ci runs when node_modules is
# missing or older than the lockfile, so the compilers are the lockfile's.
WEBDIST := internal/web/dist

web/node_modules/.package-lock.json: web/package-lock.json
	cd web && npm ci --no-audit --no-fund --silent

web-deps: web/node_modules/.package-lock.json

web: web-deps
	cd web && npm run build --silent
	@find $(WEBDIST) -mindepth 1 ! -name .gitkeep -delete
	@cp -r web/dist/. $(WEBDIST)/

typecheck: web-deps
	cd web && npm run typecheck --silent

check: typecheck
	@unformatted="$$($(GOFMT) -l .)"; if [ -n "$$unformatted" ]; then echo "gofmt needed:"; echo "$$unformatted"; exit 1; fi
	$(GO) vet ./...
	$(GO) test ./...

build: web
	@mkdir -p dist
	$(GO) build -trimpath -buildvcs=false -ldflags "$(LDFLAGS)" -o dist/mash .
	@./dist/mash version

clean:
	rm -rf dist web/dist
	@find $(WEBDIST) -mindepth 1 ! -name .gitkeep -delete
