# mash: build and check.
#
#   make check      formatting, vet, Go tests, and tsc over the page
#   make build      dist/mash with the page compiled in, version stamped
#   make web        only the page: web/ compiled by Vite into internal/web/dist
#   make typecheck  tsc over web/ (Vite strips types without checking them)
#   make dist       every platform's binary in dist/, with SHA256SUMS: what a
#                   GitHub release ships (see .github/workflows)
#   make clean
#
# GO resolves the toolchain go.mod asks for, so an older system go works.

GO      ?= $(shell go env GOROOT)/bin/go
GOFMT   ?= $(shell go env GOROOT)/bin/gofmt
VERSION ?= $(shell git describe --tags --always --dirty --exclude edge 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

export CGO_ENABLED := 0

.PHONY: check build dist web web-deps typecheck clean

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

# What a release ships: static, cgo off, the page embedded, one file each.
# Windows is left out: crush's socket and mash's process controls are Unix.
PLATFORMS := linux/amd64 linux/arm64 linux/arm/7 darwin/amd64 darwin/arm64

dist: web
	@mkdir -p dist
	@rm -f dist/mash-* dist/SHA256SUMS
	@set -e; for p in $(PLATFORMS); do \
	  os=$${p%%/*}; rest=$${p#*/}; arch=$${rest%%/*}; arm=; \
	  case $$rest in */*) arm=$${rest#*/};; esac; \
	  name=mash-$$os-$$arch$${arm:+v$$arm}; \
	  GOOS=$$os GOARCH=$$arch GOARM=$$arm $(GO) build -trimpath -buildvcs=false -ldflags "$(LDFLAGS)" -o dist/$$name . ; \
	  echo "  dist/$$name"; \
	done
	@cp deploy/mash.service dist/mash.service
	@cd dist && sha256sum mash-* mash.service > SHA256SUMS

clean:
	rm -rf dist web/dist
	@find $(WEBDIST) -mindepth 1 ! -name .gitkeep -delete
