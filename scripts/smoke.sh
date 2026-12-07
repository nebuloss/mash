#!/bin/sh
# Checks a built mash: it reports the version it was built as, serves
# /healthz with it, and has the page embedded.
#
#   scripts/smoke.sh dist/mash-linux-amd64 v0.3.0

set -eu

bin="$1"
want="$2"

printed=$("$bin" version)
echo "$printed"
[ "$printed" = "mash $want" ] || { echo "smoke: the binary reports '$printed', not 'mash $want'" >&2; exit 1; }

data=$(mktemp -d)
pid=
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$data"' EXIT
# No crush runs here: mash serves anyway and says so.
"$bin" serve -listen 127.0.0.1:18795 -data "$data" -socket "$data/none.sock" >"$data/out" 2>&1 &
pid=$!
health=
for _ in $(seq 50); do
  health=$(curl -fsS http://127.0.0.1:18795/healthz 2>/dev/null) && break
  sleep 0.2
done
echo "healthz: $health"
[ "$health" = "ok $want" ] || { cat "$data/out"; echo "smoke: /healthz does not report $want" >&2; exit 1; }

page=$(curl -fsS http://127.0.0.1:18795/)
case "$page" in
  *'/assets/'*) echo "page: embedded" ;;
  *) echo "smoke: the page is not embedded" >&2; exit 1 ;;
esac
