#!/bin/sh
# Build a commit on the build machine and install it on the machine that
# runs mash, as cafard's and claudication's scripts/deploy.sh do.
#
#   scripts/deploy.sh                 deploy HEAD
#   scripts/deploy.sh v0.2.0          deploy a tag, or any pushed ref
#   scripts/deploy.sh wip/feature     a branch under test
#
# The commit is built from the remote repository, not from this working
# tree, so it has to be pushed first. The binary goes from the build host
# straight to the target and never lands on the machine running this.
#
# The install is safe: the old binary is kept, the service is restarted,
# and /healthz must answer with the new version within 20 seconds, or the
# old binary is put back and the deploy fails.
#
# Overridable:
#   BUILD_HOST   user@host that builds              (guillaume@10.0.50.21)
#   BUILD_DIR    clone on the build host            (src/mash-deploy)
#   TARGET       user@host that runs mash           (guillaume@10.0.50.22)
#   BIN          where the binary goes on TARGET    (/usr/local/bin/mash)
#   PORT         port mash answers on, on TARGET    (8795)
#   HEALTH_URL   checked on TARGET after the restart (http://127.0.0.1:$PORT/healthz)
#   SKIP_CHECK   1 to skip `make check` before building
#   BUILD_WRAP   command prefixed to make on the build host (rtk: it keeps
#                the build's output to errors and warnings)

set -eu

BUILD_HOST="${BUILD_HOST:-guillaume@10.0.50.21}"
BUILD_DIR="${BUILD_DIR:-src/mash-deploy}"
TARGET="${TARGET:-guillaume@10.0.50.22}"
BIN="${BIN:-/usr/local/bin/mash}"
PORT="${PORT:-8795}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:$PORT/healthz}"
SKIP_CHECK="${SKIP_CHECK:-0}"
BUILD_WRAP="${BUILD_WRAP-rtk}"

# shellcheck disable=SC1007  # clearing CDPATH for this one command, not assigning
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ref="${1:-HEAD}"
git -C "$root" fetch -q --tags origin
# A branch is what was pushed, origin/<branch>, not a local branch of the
# same name, which can lag behind. HEAD, a tag or a hash is taken as given.
if git -C "$root" rev-parse --verify -q "refs/remotes/origin/$ref" >/dev/null; then
  commit=$(git -C "$root" rev-parse "refs/remotes/origin/$ref^{commit}")
else
  commit=$(git -C "$root" rev-parse --verify "$ref^{commit}")
fi
repo=$(git -C "$root" remote get-url origin)

# Pushed, or the build machine cannot fetch it.
if ! git -C "$root" branch -r --contains "$commit" | grep -q . &&
   ! git -C "$root" tag --contains "$commit" | grep -q .; then
  echo "deploy: $commit is not on any remote branch: push it first" >&2
  exit 1
fi

echo "== build $commit on $BUILD_HOST"
if [ "$SKIP_CHECK" = 1 ]; then targets="build"; else targets="check build"; fi
# Go's scratch space goes on disk: the build host's /tmp is a small tmpfs.
# shellcheck disable=SC2029  # expanded here on purpose
ssh "$BUILD_HOST" "set -e; . ~/.profile 2>/dev/null || true
  [ -d '$BUILD_DIR/.git' ] || git clone -q '$repo' '$BUILD_DIR'
  cd '$BUILD_DIR'
  git fetch -q --tags origin
  git checkout -q --detach '$commit'
  git clean -qfdx -e web/node_modules
  mkdir -p \"\$HOME/.cache/mash-gotmp\"
  export GOTMPDIR=\"\$HOME/.cache/mash-gotmp\"
  $BUILD_WRAP make $targets"

# shellcheck disable=SC2029
sum=$(ssh "$BUILD_HOST" "cd '$BUILD_DIR' && sha256sum dist/mash" | awk '{print $1}')
version=$(ssh "$BUILD_HOST" "cd '$BUILD_DIR' && ./dist/mash version" | awk '{print $2}')
echo "== built mash $version"
echo "   sha256 $sum"

echo "== copy to $TARGET"
# A private directory: a name others can guess could be prepared by them.
tmp=$(ssh "$TARGET" "mktemp -d /tmp/mash-deploy.XXXXXXXX")
# shellcheck disable=SC2029
ssh "$BUILD_HOST" "cd '$BUILD_DIR' && tar -c dist/mash deploy/mash.service" |
  ssh "$TARGET" "tar -x -C '$tmp'"

echo "== install"
# shellcheck disable=SC2029
ssh "$TARGET" "set -eu
  tmp='$tmp'; bin='$BIN'; want='$version'
  trap 'rm -rf \"\$tmp\"' EXIT
  echo '$sum  '\"\$tmp/dist/mash\" | sha256sum -c --quiet -
  [ \"\$(\"\$tmp/dist/mash\" version | awk '{print \$2}')\" = \"\$want\" ]

  # Keep the running binary to fall back on.
  if [ -x \"\$bin\" ]; then sudo cp -p \"\$bin\" \"\$bin.prev\"; fi
  sudo install -m 755 -o root -g root \"\$tmp/dist/mash\" \"\$bin\"

  unit=\"\$HOME/.config/systemd/user/mash.service\"
  unit_changed=0
  if ! cmp -s \"\$tmp/deploy/mash.service\" \"\$unit\"; then
    if [ -f \"\$unit\" ]; then cp -p \"\$unit\" \"\$tmp/unit.prev\"; fi
    unit_changed=1
    install -Dm644 \"\$tmp/deploy/mash.service\" \"\$unit\"
    systemctl --user daemon-reload
    systemctl --user enable mash >/dev/null 2>&1
    echo '   service unit updated'
  fi
  systemctl --user restart mash

  # The new version must answer, or the old one goes back.
  for i in \$(seq 1 40); do
    got=\$(curl -s -m 2 '$HEALTH_URL' | awk '{print \$2}') || true
    [ \"\$got\" = \"\$want\" ] && break
    sleep 0.5
  done
  if [ \"\$got\" != \"\$want\" ]; then
    echo \"deploy: mash \$want did not come up (healthz said: \${got:-nothing}); putting the old one back\" >&2
    if [ \"\$unit_changed\" = 1 ] && [ -f \"\$tmp/unit.prev\" ]; then
      install -m644 \"\$tmp/unit.prev\" \"\$unit\"
      systemctl --user daemon-reload
    fi
    if [ -x \"\$bin.prev\" ]; then
      sudo install -m 755 -o root -g root \"\$bin.prev\" \"\$bin\"
      systemctl --user restart mash
    fi
    journalctl --user -u mash -n 15 --no-pager -o cat >&2 || true
    exit 1
  fi
  echo \"   running \$got, old binary kept as \$bin.prev\""
echo "== deployed mash $version"
