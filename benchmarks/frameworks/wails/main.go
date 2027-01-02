package main

import (
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	pty "github.com/aymanbagabas/go-pty"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:assets
var assets embed.FS

type config struct {
	Interactive []string `json:"interactive"`
	Local       []string `json:"local"`
	SSH         []string `json:"ssh"`
}
type session struct {
	reader   io.Reader
	writer   io.Writer
	terminal pty.Pty
	stop     func()
}
type Bench struct {
	mu       sync.Mutex
	ctx      context.Context
	sessions map[int]*session
	config   config
}

func (b *Bench) Config() string { return os.Getenv("PASSPORT_LAB_CONFIG") }
func (b *Bench) Open(id int, kind string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if id < 0 || id >= 16 || b.sessions[id] != nil {
		return errors.New("invalid session")
	}
	s := &session{}
	switch kind {
	case "local", "interactive":
		args := b.config.Local
		if kind == "interactive" {
			args = b.config.Interactive
		}
		terminal, err := pty.New()
		if err != nil {
			return err
		}
		if err = terminal.Resize(80, 24); err != nil {
			terminal.Close()
			return err
		}
		cmd := terminal.Command(args[0], args[1:]...)
		if err = cmd.Start(); err != nil {
			terminal.Close()
			return err
		}
		s.reader, s.writer, s.terminal = terminal, terminal, terminal
		s.stop = func() { cmd.Process.Kill(); terminal.Close(); cmd.Wait() }
	case "ssh":
		args := b.config.SSH
		cmd := exec.Command(args[0], args[1:]...)
		configurePipeProcess(cmd)
		out, err := cmd.StdoutPipe()
		if err != nil {
			return err
		}
		in, err := cmd.StdinPipe()
		if err != nil {
			out.Close()
			return err
		}
		cmd.Stderr = os.Stderr
		if err = cmd.Start(); err != nil {
			in.Close()
			out.Close()
			return err
		}
		s.reader, s.writer = out, in
		s.stop = func() { in.Close(); cmd.Process.Kill(); out.Close(); cmd.Wait() }
	default:
		return errors.New("invalid transport")
	}
	b.sessions[id] = s
	return nil
}
func (b *Bench) session(id int) (*session, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	s := b.sessions[id]
	if s == nil {
		return nil, errors.New("closed session")
	}
	return s, nil
}
func (b *Bench) Read(id int) (string, error) {
	s, e := b.session(id)
	if e != nil {
		return "", e
	}
	buf := make([]byte, 32768)
	n, e := s.reader.Read(buf)
	if n > 0 {
		return base64.StdEncoding.EncodeToString(buf[:n]), nil
	}
	if errors.Is(e, io.EOF) {
		return "", nil
	}
	return "", e
}
func (b *Bench) Write(id int, text string) error {
	s, e := b.session(id)
	if e != nil {
		return e
	}
	_, e = io.WriteString(s.writer, text)
	return e
}
func (b *Bench) Resize(id, cols, rows int) error {
	s, e := b.session(id)
	if e != nil {
		return e
	}
	if s.terminal == nil {
		return errors.New("resize requires a PTY")
	}
	return s.terminal.Resize(cols, rows)
}
func (b *Bench) Close(id int) {
	b.mu.Lock()
	s := b.sessions[id]
	delete(b.sessions, id)
	b.mu.Unlock()
	if s != nil {
		s.stop()
	}
}
func (b *Bench) Report(line string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	f, e := os.OpenFile(os.Getenv("PASSPORT_LAB_LOG"), os.O_APPEND|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	_, e = f.WriteString(line + "\n")
	return e
}
func (b *Bench) Quit() { runtime.Quit(b.ctx) }
func main() {
	b := &Bench{sessions: make(map[int]*session)}
	if json.Unmarshal([]byte(b.Config()), &b.config) != nil || len(b.config.Local) == 0 || len(b.config.SSH) == 0 {
		panic("launch with run.mjs")
	}
	root, e := fs.Sub(assets, "assets")
	if e != nil {
		panic(e)
	}
	e = wails.Run(&options.App{Title: "Passport terminal comparison", Width: 1280, Height: 800,
		AssetServer: &assetserver.Options{Assets: root}, Bind: []interface{}{b},
		Windows:   &windows.Options{WebviewUserDataPath: filepath.Join(os.Getenv("PASSPORT_LAB_PROFILE"), "webview")},
		OnStartup: func(ctx context.Context) { b.ctx = ctx }, OnShutdown: func(context.Context) {
			for id := 0; id < 16; id++ {
				b.Close(id)
			}
		}})
	if e != nil {
		panic(e)
	}
}
