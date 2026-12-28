package backend

import (
	"github.com/yuanhua/image-gptcodex/pkg/client"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCustomHeaderProbeAndAssistant(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "demo-token" || r.Header.Get("X-Relay") != "demo" {
			t.Error("missing headers")
		}
		w.Write([]byte(`{"data":[],"output_text":"ok"}`))
	}))
	defer srv.Close()
	rows := []client.CustomHeader{{Name: "authorization", Value: "demo-token"}, {Name: "X-Relay", Value: "demo"}}
	if _, err := probeUpstream(t.Context(), ProbeUpstreamOptions{APIKey: "demo-key", BaseURL: srv.URL, CustomHeaders: rows}); err != nil {
		t.Fatal(err)
	}
	if _, err := optimizePromptWithLLM(t.Context(), srv.URL, "demo-key", "", "generate", "cat", "", "", nil, client.ProxyConfig{}, false, rows...); err != nil {
		t.Fatal(err)
	}
	if user, err := normalizeKeyringUser("headers:profile:demo-id"); err != nil || user != "headers:profile:demo-id" {
		t.Fatal("invalid slot")
	}
}
