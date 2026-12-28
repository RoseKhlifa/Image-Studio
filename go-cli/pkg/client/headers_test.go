package client

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

var demoHeaders = []CustomHeader{{" authorization ", " demo-token "}, {"X-Relay", "demo"}}

func TestValidateCustomHeaders(t *testing.T) {
	for _, name := range []string{"", "bad name", "HOST", "Content-Type", "Content-Length", "Transfer-Encoding", "Connection", "Upgrade", "Accept-Encoding", "Sec-WebSocket-Key", "x-relay", strings.Repeat("a", 129)} {
		if ApplyCustomHeaders(http.Header{}, append(demoHeaders, CustomHeader{name, "ok"})) == nil {
			t.Errorf("accepted %s", name)
		}
	}
	for _, v := range []string{"a\r", "b\n", strings.Repeat("a", 4097)} {
		if ApplyCustomHeaders(http.Header{}, []CustomHeader{{"Cookie", v}}) == nil {
			t.Error("accepted invalid value")
		}
	}
	h := http.Header{}
	if ApplyCustomHeaders(h, []CustomHeader{{"Cookie", " demo "}}) != nil || h.Get("Cookie") != "demo" {
		t.Error("cookie")
	}
	var out bytes.Buffer
	l := headerLog{dst: &out, rows: demoHeaders}
	io.WriteString(&l, "body de")
	io.WriteString(&l, "mo-token\n")
	if strings.Contains(out.String(), "token") {
		t.Fatal("split secret in log")
	}
}

func TestHTTPHeadersAndRedaction(t *testing.T) {
	for _, images := range []bool{false, true} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "demo-token" || len(r.Header.Values("Authorization")) != 1 || r.Header.Get("X-Relay") != "demo" {
				t.Error("missing custom headers")
			}
			http.Error(w, "demo-token", 403)
		}))
		var log bytes.Buffer
		opts := Options{APIKey: "demo-key", Prompt: "cat", BaseURL: srv.URL, CustomHeaders: demoHeaders}
		var err error
		if images {
			_, err = RequestImagesAPI(t.Context(), opts, &log, nil)
		} else {
			_, err = RequestAndExtract(t.Context(), &NativeTransport{}, opts, &log, nil)
		}
		srv.Close()
		if err == nil || strings.Contains(err.Error()+log.String(), "token") || !strings.Contains(log.String(), "***") {
			t.Errorf("unexpected result %v %s", err, log.String())
		}
	}
}
