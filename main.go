// Command mash serves the crush sessions of this machine as a web
// app, so they can be followed and fed messages and files from a phone or
// another computer.
//
//	mash            print the URL, a one-time login link and its QR code
//	mash serve      run the server
//	mash token      print the API token for curl and scripts
//	mash logout-all sign every device out
//
// Inside crush, type `!mash` to get the link and QR code in the chat.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/nebuloss/mash/internal/crush"
	"github.com/nebuloss/mash/internal/hub"
	"github.com/nebuloss/mash/internal/qrterm"
	"github.com/nebuloss/mash/internal/web"
)

var version = "dev"

func main() {
	cmd := "link"
	args := os.Args[1:]
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	var err error
	switch cmd {
	case "link":
		err = runLink(args)
	case "serve":
		err = runServe(args)
	case "token":
		err = runToken(args)
	case "logout-all":
		err = runLogoutAll(args)
	case "version":
		fmt.Println("mash", version)
	case "help", "-h", "--help":
		fmt.Print(usage)
	default:
		err = fmt.Errorf("unknown command %q\n\n%s", cmd, usage)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "mash:", err)
		os.Exit(1)
	}
}

const usage = `mash serves this machine's crush sessions as a web app.

  mash             print the URL, a one-time login link and its QR code
  mash serve       run the server (flags: -listen, -url, -socket, -data, -max-upload)
  mash token       print the API token for curl and scripts
  mash logout-all  sign every device out
  mash version

Inside crush, type !mash to get the link and QR code in the chat.
`

func defaultDataDir() string {
	if d := os.Getenv("MASH_DATA"); d != "" {
		return d
	}
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		return filepath.Join(d, "mash")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".local", "share", "mash")
}

func runServe(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	listen := fs.String("listen", envOr("MASH_LISTEN", ":8795"), "address to listen on")
	publicURL := fs.String("url", os.Getenv("MASH_URL"), "URL devices use to reach this server (default: http://<LAN address>:<port>)")
	socket := fs.String("socket", envOr("MASH_SOCKET", crush.DefaultSocket()), "crush server socket")
	dataDir := fs.String("data", defaultDataDir(), "data directory for secrets")
	maxUpload := fs.Int64("max-upload", 2<<30, "largest upload in bytes")
	debug := fs.Bool("debug", false, "debug logging")
	_ = fs.Parse(args)

	level := slog.LevelInfo
	if *debug {
		level = slog.LevelDebug
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level})))

	store := web.Store{Dir: *dataDir}
	if _, err := store.CookieKey(); err != nil {
		return fmt.Errorf("data directory %s: %w", *dataDir, err)
	}
	if _, err := store.Token(); err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		return err
	}
	base := *publicURL
	if base == "" {
		base = guessURL(ln.Addr().(*net.TCPAddr).Port)
	}
	base = strings.TrimRight(base, "/")
	// `mash` reads this to print links, so it needs no flags of its own.
	if err := os.WriteFile(filepath.Join(*dataDir, "url"), []byte(base+"\n"), 0o600); err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	c := crush.New(*socket)
	h := hub.New(c)
	go h.Run(ctx)
	go func() {
		t := time.NewTicker(10 * time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				store.PruneCodes()
			}
		}
	}()

	srv := &http.Server{
		Handler:           web.New(c, h, store, *maxUpload),
		ReadHeaderTimeout: 15 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}
	slog.Info("mash listening", "listen", ln.Addr().String(), "url", base, "crush", *socket, "version", version)
	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(sctx)
	return nil
}

// guessURL picks the first private IPv4 address, which is what other
// devices on the LAN can reach.
func guessURL(port int) string {
	host := "localhost"
	if addrs, err := net.InterfaceAddrs(); err == nil {
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil && ipn.IP.IsPrivate() {
				host = ipn.IP.String()
				break
			}
		}
	}
	return fmt.Sprintf("http://%s:%d", host, port)
}

func serverURL(store web.Store) (string, error) {
	b, err := os.ReadFile(filepath.Join(store.Dir, "url"))
	if err != nil {
		return "", errors.New("mash serve has never run here (start it: systemctl --user start mash)")
	}
	base := strings.TrimSpace(string(b))
	cl := http.Client{Timeout: 2 * time.Second}
	resp, err := cl.Get(base + "/healthz")
	if err != nil {
		return base, fmt.Errorf("mash is not answering at %s (systemctl --user status mash)", base)
	}
	resp.Body.Close()
	return base, nil
}

func runLink(args []string) error {
	fs := flag.NewFlagSet("link", flag.ExitOnError)
	dataDir := fs.String("data", defaultDataDir(), "data directory")
	noQR := fs.Bool("no-qr", false, "print the link only")
	_ = fs.Parse(args)

	store := web.Store{Dir: *dataDir}
	base, err := serverURL(store)
	if err != nil {
		return err
	}
	code, err := store.NewCode()
	if err != nil {
		return err
	}
	link := base + "/login?code=" + code
	// The links come first: crush folds long ! output after a few lines,
	// and they are what is needed on a device that is already signed in or
	// can open a link. The QR code follows, for a phone.
	fmt.Printf("mash   %s\n", base)
	fmt.Printf("login  %s  (once, 15 min)\n", link)
	if !*noQR {
		s, err := qrterm.Render(link)
		if err != nil {
			return err
		}
		fmt.Println("\nScan to sign a phone in (in crush: select this and press space to unfold):")
		fmt.Print(s)
	}
	return nil
}

func runToken(args []string) error {
	fs := flag.NewFlagSet("token", flag.ExitOnError)
	dataDir := fs.String("data", defaultDataDir(), "data directory")
	_ = fs.Parse(args)
	store := web.Store{Dir: *dataDir}
	tok, err := store.Token()
	if err != nil {
		return err
	}
	base, _ := serverURL(store)
	fmt.Println(tok)
	fmt.Fprintf(os.Stderr, "\nSend a file and a message to a session from any machine:\n"+
		"  curl -H 'Authorization: Bearer %s' \\\n    -F text='have a look' -F file=@build.log \\\n    %s/api/ws/<workspace>/sessions/<session>/send\n", tok, base)
	return nil
}

func runLogoutAll(args []string) error {
	fs := flag.NewFlagSet("logout-all", flag.ExitOnError)
	dataDir := fs.String("data", defaultDataDir(), "data directory")
	_ = fs.Parse(args)
	if err := (web.Store{Dir: *dataDir}).RotateCookieKey(); err != nil {
		return err
	}
	fmt.Println("Every device is signed out. Run mash for a new login link.")
	return nil
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
