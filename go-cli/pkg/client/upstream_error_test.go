package client

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func runStreamingRequestAgainst(t *testing.T, status int, body string) (error, int) {
	t.Helper()
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		fmt.Fprint(w, body)
	}))
	defer srv.Close()

	original := RetryBackoffSeconds
	RetryBackoffSeconds = 0
	t.Cleanup(func() { RetryBackoffSeconds = original })

	transport := &injectingTransport{inner: &NativeTransport{}, url: srv.URL}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	_, _, err := RequestAndExtractWithRetries(
		ctx, transport,
		Options{APIKey: "sk-test", Prompt: "p", Size: "1024x1024", Quality: "auto", BaseURL: "https://test.local"},
		t.TempDir(), "20261205-220000",
		nil, nil,
	)
	return err, hits
}

func TestStreamingRequestKeepsTheUpstreamErrorBody(t *testing.T) {
	err, hits := runStreamingRequestAgainst(t, http.StatusUnauthorized, `{"code":"INVALID_API_KEY","message":"Invalid API key"}`)
	if err == nil {
		t.Fatal("expected an error")
	}
	want := `upstream HTTP 401: {"code":"INVALID_API_KEY","message":"Invalid API key"}`
	if err.Error() != want {
		t.Fatalf("err = %q, want %q", err.Error(), want)
	}
	var httpErr *UpstreamHTTPError
	if !errors.As(err, &httpErr) || httpErr.StatusCode != http.StatusUnauthorized {
		t.Fatalf("err = %#v, want *UpstreamHTTPError with status 401", err)
	}
	// A rejected key stays rejected: one request, no retries.
	if hits != 1 {
		t.Fatalf("hits = %d, want 1", hits)
	}
}

func TestStreamingRequestDoesNotRetryAMissingModel(t *testing.T) {
	err, hits := runStreamingRequestAgainst(t, http.StatusNotFound, `{"error":{"message":"The model 'x' does not exist","code":"model_not_found"}}`)
	if err == nil || !strings.Contains(err.Error(), "model_not_found") {
		t.Fatalf("err = %v, want the model_not_found body", err)
	}
	if hits != 1 {
		t.Fatalf("hits = %d, want 1", hits)
	}
}

func TestStreamingRequestStillRetriesServerErrors(t *testing.T) {
	err, hits := runStreamingRequestAgainst(t, http.StatusServiceUnavailable, `{"error":{"message":"The engine is currently overloaded"}}`)
	if err == nil || !strings.Contains(err.Error(), "upstream HTTP 503: ") {
		t.Fatalf("err = %v, want an HTTP 503 error with its body", err)
	}
	if hits < 2 {
		t.Fatalf("hits = %d, want the request retried", hits)
	}
}

func TestUpstreamBodyPreviewFoldsAndCutsLongBodies(t *testing.T) {
	if got := upstreamBodyPreview("  <html>\n  <body>Bad gateway</body>\n</html>\n"); got != "<html> <body>Bad gateway</body> </html>" {
		t.Fatalf("folded preview = %q", got)
	}
	long := strings.Repeat("额", upstreamErrorPreviewRunes+10)
	got := upstreamBodyPreview(long)
	if !strings.HasSuffix(got, "...") || len([]rune(got)) != upstreamErrorPreviewRunes+3 {
		t.Fatalf("cut preview has %d runes", len([]rune(got)))
	}
	if (&UpstreamHTTPError{StatusCode: 502}).Error() != "upstream HTTP 502" {
		t.Fatal("an empty body should leave just the status")
	}
}
