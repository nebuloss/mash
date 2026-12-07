# crush-web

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

crush-web talks to crush's local server (crush's client/server mode), so it
sees the same sessions as your terminals. Each uploaded file is saved under
the project's `.crush/uploads/` and its path is added to your message, so
the agent can open, unpack or grep it. Images also go to the model directly;
the page sends a copy resized to 2000px, which providers accept, and keeps
the original on disk. Small text files are attached as text.

crush-web only watches crush while a page is open, and lets go shortly after
the last one closes, so crush can still close projects and stop its server.

## Setup

1. Turn on crush's client/server mode, in `~/.config/crush/crush.json`:

   ```json
   { "options": { "experimental": { "client_server": true } } }
   ```

   Crush sessions started afterwards run through one local server.

2. Install and start crush-web as a user service:

   ```sh
   install -Dm755 crush-web ~/.local/bin/crush-web
   install -Dm644 deploy/crush-web.service ~/.config/systemd/user/crush-web.service
   systemctl --user daemon-reload && systemctl --user enable --now crush-web
   loginctl enable-linger "$USER"
   ```

3. Sign a device in: in crush type `!crush-web` (or run `crush-web` in a
   terminal), then scan the QR code or open the link. A link works once, for
   15 minutes; the device then stays signed in for a year.

## Security

The page can make your agents do anything they can do, so treat it like a
shell on the machine. It listens on port 8795 of every interface and refuses
everything without a login. There are no passwords: only a one-time link
from the machine itself signs a device in. `crush-web logout-all` signs
every device out. Put it behind HTTPS (a reverse proxy, with
`CRUSH_WEB_URL` set) before exposing it beyond your LAN.

## From scripts

```sh
crush-web token   # prints the API token and a curl example
curl -H "Authorization: Bearer $TOKEN" -F text='build failed' -F file=@build.log \
  http://<host>:8795/api/ws/<workspace>/sessions/<session>/send
```

## Building

```sh
go build -o crush-web .
```

The page has no build step: plain HTML, CSS and JavaScript embedded in the
binary, with [marked](https://github.com/markedjs/marked) and
[DOMPurify](https://github.com/cure53/DOMPurify) vendored in
`internal/web/static/vendor`.
