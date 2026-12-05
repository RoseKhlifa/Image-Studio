package client

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"
)

// upstreamErrorPreviewRunes caps how much of an error body goes into the
// message. The full body is still in the raw response log.
const upstreamErrorPreviewRunes = 400

// UpstreamHTTPError is returned when the upstream answers a streaming request
// with an error status. The body preview keeps the upstream's own code and
// message (for example {"code":"INVALID_API_KEY",...}) in the error text, so
// the app can tell the user what went wrong without opening the log.
type UpstreamHTTPError struct {
	StatusCode  int
	BodyPreview string
}

func (e *UpstreamHTTPError) Error() string {
	if e.BodyPreview == "" {
		return fmt.Sprintf("upstream HTTP %d", e.StatusCode)
	}
	return fmt.Sprintf("upstream HTTP %d: %s", e.StatusCode, e.BodyPreview)
}

// upstreamBodyPreview folds the body onto one line and cuts it at
// upstreamErrorPreviewRunes without splitting a character.
func upstreamBodyPreview(body string) string {
	text := strings.Join(strings.Fields(body), " ")
	if utf8.RuneCountInString(text) <= upstreamErrorPreviewRunes {
		return text
	}
	runes := []rune(text)
	return string(runes[:upstreamErrorPreviewRunes]) + "..."
}

// isPermanentHTTPFailure reports errors that the same request cannot fix by
// trying again: a rejected key (401) or a missing model or path (404).
// Retrying those only makes the user wait for the same answer.
func isPermanentHTTPFailure(err error) bool {
	var httpErr *UpstreamHTTPError
	if !errors.As(err, &httpErr) {
		return false
	}
	switch httpErr.StatusCode {
	case http.StatusUnauthorized, http.StatusNotFound:
		return true
	}
	return false
}

// withUpstreamCode appends the upstream's error code to its message unless
// the message already names it. The code (insufficient_quota,
// invalid_api_key, ...) still says what went wrong when the message is
// localized or vague, and the app reads it to explain the error.
func withUpstreamCode(message, code string) string {
	code = strings.TrimSpace(code)
	if code == "" || strings.Contains(message, code) {
		return message
	}
	return fmt.Sprintf("%s (code: %s)", message, code)
}
