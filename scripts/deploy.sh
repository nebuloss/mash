#!/bin/sh
# Installs a mash release from GitHub on the machine that runs it. Nothing
# is built here or on a build host: GitHub Actions builds every platform
# (.github/workflows), and the target downloads its own binary.
#
#   scripts/deploy.sh                 the edge pre-release: main, as CI built it
#   scripts/deploy.sh v0.3.0          a tagged release
#   scripts/deploy.sh latest          the newest tagged release
#
# For edge, the script first waits for CI to have built the commit at the
# tip of origin/main, so "push, then deploy" installs what was pushed.
#
# The install is safe: the download is checked against SHA256SUMS, the old
# binary is kept, the service is restarted, and /healthz must answer with
# the new version within 20 seconds, or the old binary goes back.
#
# Overridable:
#   REPO         GitHub repository                   (nebuloss/mash)
#   TARGET       user@host that runs mash            (guillaume@10.0.50.22)
#   BIN          where the binary goes on TARGET     (/usr/local/bin/mash)
#   PORT         port mash answers on, on TARGET     (8795)
#   HEALTH_URL   checked on TARGET after the restart (http://127.0.0.1:$PORT/healthz)
#   WAIT         seconds to wait for CI to build edge (900; 0 to not wait)

set -eu

REPO="${REPO:-nebuloss/mash}"
TARGET="${TARGET:-guillaume@10.0.50.22}"
BIN="${BIN:-/usr/local/bin/mash}"
PORT="${PORT:-8795}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:$PORT/healthz}"
WAIT="${WAIT:-900}"

release="${1:-edge}"
expect=
case "$release" in
  latest) base="https://github.com/$REPO/releases/latest/download" ;;
  *) base="https://github.com/$REPO/releases/download/$release" ;;
esac

# Edge is rebuilt by CI after each push to main: wait until it holds the
# commit at the tip of origin/main.
if [ "$release" = edge ] && [ "$WAIT" -gt 0 ]; then
  # shellcheck disable=SC1007  # clearing CDPATH for this one command, not assigning
  root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
  git -C "$root" fetch -q --force --tags origin main
  want=$(git -C "$root" rev-parse origin/main)
  # The version CI stamps on it, as the Makefile computes it.
  expect=$(git -C "$root" describe --tags --always --exclude edge "$want")
  echo "== waiting for CI to publish $want as edge"
  waited=0
  while :; do
    got=$(curl -fsSL "$base/COMMIT" 2>/dev/null || true)
    [ "$got" = "$want" ] && break
    if [ "$waited" -ge "$WAIT" ]; then
      echo "deploy: edge is still ${got:-missing}, not $want, after ${WAIT}s: did CI fail? (https://github.com/$REPO/actions)" >&2
      exit 1
    fi
    sleep 15
    waited=$((waited + 15))
  done
fi

echo "== install $release on $TARGET"
# shellcheck disable=SC2029  # expanded here on purpose
ssh "$TARGET" "set -eu
  base='$base'; bin='$BIN'; expect='$expect'
  case \"\$(uname -s)/\$(uname -m)\" in
    Linux/x86_64) asset=mash-linux-amd64 ;;
    Linux/aarch64|Linux/arm64) asset=mash-linux-arm64 ;;
    Linux/armv7l|Linux/armv8l) asset=mash-linux-armv7 ;;
    Darwin/x86_64) asset=mash-darwin-amd64 ;;
    Darwin/arm64) asset=mash-darwin-arm64 ;;
    *) echo \"deploy: no mash build for \$(uname -sm)\" >&2; exit 1 ;;
  esac
  # A private directory: a name others can guess could be prepared by them.
  tmp=\$(mktemp -d /tmp/mash-deploy.XXXXXXXX)
  trap 'rm -rf \"\$tmp\"' EXIT
  cd \"\$tmp\"
  # A release being replaced can serve old files for a moment: read again
  # until the binary is the version asked for and matches its checksum.
  for try in 1 2 3 4 5 6; do
    for f in \"\$asset\" mash.service SHA256SUMS COMMIT; do
      curl -fsSL --retry 3 -o \"\$f\" \"\$base/\$f\"
    done
    chmod 755 \"\$asset\"
    want=\$(./\"\$asset\" version | awk '{print \$2}')
    if grep -E \" (\$asset|mash.service)\\\$\" SHA256SUMS | sha256sum -c --quiet - 2>/dev/null &&
       { [ -z \"\$expect\" ] || [ \"\$want\" = \"\$expect\" ]; }; then
      break
    fi
    if [ \"\$try\" = 6 ]; then
      echo \"deploy: the release still serves mash \$want, not \${expect:-a build matching SHA256SUMS}\" >&2
      exit 1
    fi
    sleep 10
  done
  echo \"   mash \$want (\$asset, commit \$(cut -c1-12 COMMIT))\"

  # Keep the running binary to fall back on.
  if [ -x \"\$bin\" ]; then sudo cp -p \"\$bin\" \"\$bin.prev\"; fi
  sudo install -m 755 -o root -g root \"\$asset\" \"\$bin\"

  unit=\"\$HOME/.config/systemd/user/mash.service\"
  unit_changed=0
  if ! cmp -s mash.service \"\$unit\"; then
    if [ -f \"\$unit\" ]; then cp -p \"\$unit\" unit.prev; fi
    unit_changed=1
    install -Dm644 mash.service \"\$unit\"
    systemctl --user daemon-reload
    systemctl --user enable mash >/dev/null 2>&1
    echo '   service unit updated'
  fi
  systemctl --user restart mash

  # The new version must answer, or the old one goes back.
  got=
  for i in \$(seq 1 40); do
    got=\$(curl -s -m 2 '$HEALTH_URL' | awk '{print \$2}') || true
    [ \"\$got\" = \"\$want\" ] && break
    sleep 0.5
  done
  if [ \"\$got\" != \"\$want\" ]; then
    echo \"deploy: mash \$want did not come up (healthz said: \${got:-nothing}); putting the old one back\" >&2
    if [ \"\$unit_changed\" = 1 ] && [ -f unit.prev ]; then
      install -m644 unit.prev \"\$unit\"
      systemctl --user daemon-reload
    fi
    if [ -x \"\$bin.prev\" ]; then
      sudo install -m 755 -o root -g root \"\$bin.prev\" \"\$bin\"
      systemctl --user restart mash
    fi
    journalctl --user -u mash -n 15 --no-pager -o cat >&2 || true
    exit 1
  fi
  echo \"   running \$got, old binary kept as \$bin.prev\"
  echo \"\$got\" > \"\$tmp/version\""
echo "== deployed"
