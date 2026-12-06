package timereview

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	activityUploadPath    = "/app/todo/action/add"
	activityUploadTimeout = 30 * time.Second
	activityAckLimit      = 64 << 10
)

// ErrUnauthorized reports rejection of the upload's session by the backend.
var ErrUnauthorized = errors.New("activity upload unauthorized")

var (
	errInvalidActivityBackend = errors.New("activity backend must be loopback or the configured product HTTPS base")
	errInvalidActivityACK     = errors.New("invalid activity acknowledgement")
)

type backendPolicy struct{ product string }

func (policy backendPolicy) validate(backend string) (string, error) {
	if policy.product == "" {
		return validateBackend(backend)
	}
	base, err := canonicalBackend(backend, true)
	if err != nil || base != policy.product {
		return "", errInvalidActivityBackend
	}
	return base, nil
}

func validateBackend(backend string) (string, error) {
	return canonicalBackend(backend, false)
}

// Normalize the backend identity once so trailing slashes, host case and the
// default port do not create separate queues for the same base.
func canonicalBackend(backend string, product bool) (string, error) {
	origin, err := url.Parse(backend)
	if err != nil || (origin.Scheme != "http" && origin.Scheme != "https") ||
		origin.Opaque != "" || origin.User != nil || strings.ContainsAny(backend, "?#") || strings.HasSuffix(origin.Host, ":") {
		return "", errInvalidActivityBackend
	}
	prefix := strings.TrimRight(origin.Path, "/")
	if product && (origin.Scheme != "https" || origin.EscapedPath() != origin.Path || !validBasePrefix(prefix)) ||
		!product && origin.EscapedPath() != "" && origin.EscapedPath() != "/" {
		return "", errInvalidActivityBackend
	}
	hostname := strings.ToLower(origin.Hostname())
	address, err := netip.ParseAddr(hostname)
	if err == nil {
		if address.Is4In6() || address.Zone() != "" || (!product && !address.IsLoopback()) {
			return "", errInvalidActivityBackend
		}
		hostname = address.String()
	} else if !product || !validBackendHost(hostname) {
		return "", errInvalidActivityBackend
	}
	if strings.HasPrefix(origin.Host, "[") != address.Is6() {
		return "", errInvalidActivityBackend
	}
	host := hostname
	if address.Is6() {
		host = "[" + hostname + "]"
	}
	if portText := origin.Port(); portText != "" {
		port, err := strconv.ParseUint(portText, 10, 16)
		if err != nil || port == 0 {
			return "", errInvalidActivityBackend
		}
		if !(origin.Scheme == "http" && port == 80) && !(origin.Scheme == "https" && port == 443) {
			host = net.JoinHostPort(hostname, strconv.FormatUint(port, 10))
		}
	}
	return origin.Scheme + "://" + host + prefix, nil
}

func validBasePrefix(prefix string) bool {
	if prefix == "" {
		return true
	}
	for _, segment := range strings.Split(strings.TrimPrefix(prefix, "/"), "/") {
		if segment == "" || segment == "." || segment == ".." || strings.ContainsFunc(segment, func(r rune) bool {
			return !asciiAlphanumeric(r) && !strings.ContainsRune("-._~", r)
		}) {
			return false
		}
	}
	return true
}

func validBackendHost(host string) bool {
	if len(host) > 253 {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' ||
			strings.ContainsFunc(label, func(r rune) bool { return !asciiAlphanumeric(r) && r != '-' }) {
			return false
		}
	}
	return true
}

func asciiAlphanumeric(r rune) bool {
	return r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9'
}

func newTransport() *http.Client {
	return &http.Client{
		Transport:     &http.Transport{IdleConnTimeout: 90 * time.Second},
		Timeout:       activityUploadTimeout,
		CheckRedirect: rejectActivityRedirect,
	}
}

func rejectActivityRedirect(*http.Request, []*http.Request) error {
	return http.ErrUseLastResponse
}

func (policy backendPolicy) upload(ctx context.Context, client *http.Client, backend, token, key, encodedForm string) error {
	return policy.postUpload(ctx, client, backend, token, key, activityUploadPath, encodedForm)
}

func (policy backendPolicy) postUpload(ctx context.Context, client *http.Client, backend, token, key, path, encodedForm string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	base, err := policy.validate(backend)
	if err != nil {
		return err
	}
	operation := "activity"
	if path == iconUploadPath {
		operation = "icon"
	}
	if token == "" || (path == activityUploadPath && key == "") || strings.Trim(token, " 	") != token || strings.Trim(key, " 	") != key {
		return errors.New("invalid " + operation + " upload headers")
	}
	// Let the outbox owner retry. A one-shot body leaves GetBody nil and
	// prevents net/http replaying this POST because of Idempotency-Key.
	form := strings.NewReader(encodedForm)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+path, io.NopCloser(form))
	if err != nil {
		return errors.New("invalid " + operation + " upload request")
	}
	req.ContentLength = int64(form.Len())
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Authorization", token)
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}

	if client == nil {
		client = newTransport()
		defer client.CloseIdleConnections()
	}
	requestClient := *client
	requestClient.CheckRedirect = rejectActivityRedirect
	requestClient.Jar = nil
	if requestClient.Timeout <= 0 {
		requestClient.Timeout = activityUploadTimeout
	}
	switch transport := requestClient.Transport.(type) {
	case nil:
		direct := newTransport()
		requestClient.Transport = direct.Transport
		defer direct.CloseIdleConnections()
	case *http.Transport:
		if transport.Proxy != nil {
			direct := transport.Clone()
			direct.Proxy = nil
			requestClient.Transport = direct
			defer direct.CloseIdleConnections()
		}
	}

	resp, err := requestClient.Do(req)
	if err != nil {
		return activityTransferError(ctx, err, operation+" upload request failed")
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized {
			return ErrUnauthorized
		}
		return fmt.Errorf("%s upload returned HTTP %d", operation, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, activityAckLimit+1))
	resp.Body.Close()
	if err != nil {
		return activityTransferError(ctx, err, operation+" acknowledgement read failed")
	}
	code, err := activityAcknowledgementCode(body)
	if err != nil {
		return err
	}
	switch code {
	case 0, 1000:
		return ctx.Err()
	case http.StatusUnauthorized:
		return ErrUnauthorized
	default:
		return errors.New(operation + " upload rejected")
	}
}

func activityTransferError(ctx context.Context, err error, message string) error {
	if ctxErr := ctx.Err(); ctxErr != nil {
		return ctxErr
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return context.DeadlineExceeded
	}
	// HTTP and body errors may include a URL, header or response content.
	return errors.New(message)
}

func activityAcknowledgementCode(body []byte) (int, error) {
	if len(body) > activityAckLimit || !json.Valid(body) {
		return 0, errInvalidActivityACK
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if opening, err := decoder.Token(); err != nil || opening != json.Delim('{') {
		return 0, errInvalidActivityACK
	}
	var code *int
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return 0, errInvalidActivityACK
		}
		if strings.EqualFold(key.(string), "code") {
			if code != nil || decoder.Decode(&code) != nil || code == nil {
				return 0, errInvalidActivityACK
			}
			continue
		}
		var ignored json.RawMessage
		if err := decoder.Decode(&ignored); err != nil {
			return 0, errInvalidActivityACK
		}
	}
	if code == nil {
		return 0, errInvalidActivityACK
	}
	return *code, nil
}
