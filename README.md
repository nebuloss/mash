# mash

Follow your [crush](https://github.com/charmbracelet/crush) sessions from a
phone or another computer, and talk to them: messages, photos and any file.

- Every project and session open on the machine, live, subagents included.
  The session a terminal is showing is marked and opened by default.
- The chat as crush has it: markdown, thinking, tool calls with their output,
  subagent reports, images.
- Send a message with attachments: photos from the camera or library,
  screenshots, logs, archives, anything. Paste or drag and drop on a
  computer.
- Start a session, stop a running one.

## How it works

mash talks to crush's local server (crush's client/server mode), so it
sees the same sessions as your terminals. Each uploaded file is saved under
the project's `.crush/uploads/` and its path is added to your message, so
the agent can open, unpack or grep it. Images also go to the model directly;
the page sends a copy resized to 2000px, which providers accept, and keeps
the original on disk. Small text files are attached as text.

mash only watches crush while a page is open, and lets go shortly after
the last one closes, so crush can still close projects and stop its server.

## Setup

1. Turn on crush's client/server mode, in `~/.config/crush/crush.json`:

   ```json
   { "options": { "experimental": { "client_server": true } } }
   ```

   Crush sessions started afterwards run through one local server.

2. Install and start mash as a user service. Put the binary on the system
   path: crush runs `!` commands in its server, whose `PATH` is whatever the
   first crush started with, which may lack `~/.local/bin`.

   Each [release](https://github.com/nebuloss/mash/releases) has a binary
   for Linux (amd64, arm64, armv7) and macOS (amd64, arm64), with
   `SHA256SUMS`; `edge` is the tip of `main`.

   ```sh
   curl -fLo mash https://github.com/nebuloss/mash/releases/latest/download/mash-linux-amd64
   sudo install -m755 mash /usr/local/bin/mash
   install -Dm644 deploy/mash.service ~/.config/systemd/user/mash.service
   systemctl --user daemon-reload && systemctl --user enable --now mash
   loginctl enable-linger "$USER"
   ```

3. Sign a device in: in crush type `!mash` (or run `mash` in a
   terminal), then scan the QR code or open the link. A link works once, for
   15 minutes; the device then stays signed in for a year.

## Security

The page can make your agents do anything they can do, so treat it like a
shell on the machine. It listens on port 8795 of every interface and refuses
everything without a login. There are no passwords: only a one-time link
from the machine itself signs a device in. `mash logout-all` signs
every device out. Put it behind HTTPS (a reverse proxy, with
`MASH_URL` set) before exposing it beyond your LAN.

## From scripts

```sh
mash token   # prints the API token and a curl example
curl -H "Authorization: Bearer $TOKEN" -F text='build failed' -F file=@build.log \
  http://<host>:8795/api/ws/<workspace>/sessions/<session>/send
```

## Releases and deploying

GitHub Actions checks every push and pull request (`make check`, every
platform built and smoke-tested, shellcheck). A push to `main` refreshes
the `edge` pre-release; a `v*` tag makes a release.

```sh
scripts/deploy.sh            # edge: main, once CI has built the pushed commit
scripts/deploy.sh v0.3.0     # a tagged release
scripts/deploy.sh latest     # the newest tagged release
```

Nothing is built for a deploy: the target downloads the binary for its
platform from the release, checks it against `SHA256SUMS`, installs it with
the old one kept, and restarts the service. If `/healthz` does not answer
with the new version within 20 seconds, the old binary is put back. For
`edge`, the script first waits for CI to publish the commit at the tip of
`origin/main`. `TARGET` and friends are listed at the top of the script.

To cut a release: `git tag v0.3.0 && git push origin v0.3.0`.

Open pages notice the new version once mash restarts: they reload by
themselves when nothing would be lost (chat drafts are kept anyway), or
offer to when files wait to be sent or a question is half answered.

## Building

```sh
make check build   # dist/mash for this machine
make dist          # every platform, with SHA256SUMS: what a release ships
```

The page is TypeScript in `web/`, built by Vite and embedded in the binary
from `internal/web/dist`; `make` runs `npm ci` when needed.
