package client

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"
)

var token = regexp.MustCompile("^[A-Za-z0-9!#$%&'*+.^_~`|-]+$")
var control = regexp.MustCompile("[\\x00-\\x08\\x0a-\\x1f\\x7f]")

type CustomHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func ApplyCustomHeaders(dst http.Header, rows []CustomHeader) error {
	if len(rows) > 20 {
		return errors.New("自定义请求头最多 20 个")
	}
	seen := map[string]bool{}
	for _, row := range rows {
		name := strings.TrimSpace(row.Name)
		key := strings.ToLower(name)
		if !token.MatchString(name) || len(name) > 128 || seen[key] {
			return errors.New("自定义请求头名称无效或重复")
		}
		seen[key] = true
		switch key {
		case "host", "content-length", "content-type", "transfer-encoding", "connection", "upgrade", "accept-encoding":
			return errors.New("禁止覆盖此请求头")
		}
		if strings.HasPrefix(key, "sec-websocket-") {
			return errors.New("禁止覆盖 WebSocket 握手头")
		}
		value := strings.TrimSpace(row.Value)
		if control.MatchString(row.Value) || utf8.RuneCountInString(value) > 4096 {
			return errors.New("自定义请求头值无效")
		}
		dst.Set(name, value)
	}
	return nil
}

func DoUpstream(cli *http.Client, req *http.Request, rows []CustomHeader) (*http.Response, error) {
	if len(rows) == 0 {
		return cli.Do(req)
	}
	if err := ApplyCustomHeaders(req.Header, rows); err != nil {
		return nil, err
	}
	local := *cli
	local.CheckRedirect = func(*http.Request, []*http.Request) error { return errors.New("自定义请求头不允许重定向") }
	return local.Do(req)
}

func MaskHeaders(s string, rows []CustomHeader) string {
	for _, row := range rows {
		if v := strings.TrimSpace(row.Value); v != "" {
			s = strings.ReplaceAll(s, v, "***")
		}
	}
	return s
}

func maskError(err *error, rows []CustomHeader) {
	if *err != nil && len(rows) > 0 {
		if msg := MaskHeaders((*err).Error(), rows); msg != (*err).Error() {
			*err = errors.New(msg)
		}
	}
}

// A transport may split a secret across writes. Buffer through the next
// newline (header values cannot contain line breaks) before writing logs.
type headerLog struct {
	dst     io.Writer
	rows    []CustomHeader
	pending bytes.Buffer
}

func (l *headerLog) Write(p []byte) (int, error) {
	if i := bytes.LastIndexByte(p, '\n'); i >= 0 {
		l.pending.Write(p[:i+1])
		if err := l.flush(); err != nil {
			return 0, err
		}
		l.pending.Write(p[i+1:])
	} else {
		l.pending.Write(p)
	}
	return len(p), nil
}

func (l *headerLog) flush() error {
	if l.pending.Len() == 0 {
		return nil
	}
	_, err := io.WriteString(l.dst, MaskHeaders(l.pending.String(), l.rows))
	l.pending.Reset()
	return err
}

func (l *headerLog) finish(err *error) {
	if e := l.flush(); e != nil && *err == nil {
		*err = e
	}
	maskError(err, l.rows)
}
