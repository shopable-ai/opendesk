package localagent

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"
)

const Protocol = "opendesk.local-agent.command.v1"

const (
	requestKind     = "local-agent.request"
	inspectionKind  = "local-agent.inspect"
	responseKind    = "local-agent.response"
	eventKind       = "local-agent.event"
	MaxRequestBytes = 200 << 10
	maxPromptBytes  = 32 << 10
)

var (
	canonicalUUID     = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	providerID        = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	receiptToken      = regexp.MustCompile(`^[a-f0-9]{64}$`)
	errInvalidRequest = errors.New("invalid local agent request")
)

type Request struct {
	V                 int    `json:"v"`
	Kind              string `json:"kind"`
	Protocol          string `json:"protocol"`
	RequestID         string `json:"requestId"`
	TaskID            string `json:"taskId"`
	Action            string `json:"action"`
	Agent             string `json:"agent"`
	WorkspaceID       string `json:"workspaceId"`
	Title             string `json:"title,omitempty"`
	Prompt            string `json:"prompt,omitempty"`
	ThreadID          string `json:"threadId,omitempty"`
	ExpectedTurnID    string `json:"expectedTurnId,omitempty"`
	PreviousRequestID string `json:"previousRequestId,omitempty"`
	RepairReceipt     string `json:"repairReceipt,omitempty"`
	ReturnMode        string `json:"returnMode"`
	ConversationID    string `json:"conversationId"`
	OriginalRequestID string `json:"originalRequestId,omitempty"`
}

type Response struct {
	V         int            `json:"v"`
	Kind      string         `json:"kind"`
	Protocol  string         `json:"protocol"`
	RequestID string         `json:"requestId"`
	Result    *Result        `json:"result,omitempty"`
	Error     *ResponseError `json:"error,omitempty"`
}

const maxObservedCommandExits = 12

type Result struct {
	TaskID                   string  `json:"taskId"`
	ThreadID                 string  `json:"threadId,omitempty"`
	TurnID                   string  `json:"turnId,omitempty"`
	Status                   string  `json:"status"`
	Summary                  string  `json:"summary,omitempty"`
	Output                   string  `json:"output,omitempty"`
	EventSeq                 uint64  `json:"eventSeq,omitempty"`
	Events                   []Event `json:"events,omitempty"`
	RepairReceipt            string  `json:"repairReceipt,omitempty"`
	ObservedCommandExitCodes []int   `json:"observedCommandExitCodes,omitempty"`
}

type Event struct {
	EventSeq      uint64 `json:"eventSeq"`
	Status        string `json:"status"`
	Summary       string `json:"summary,omitempty"`
	Path          string `json:"path,omitempty"`
	CommandStatus string `json:"commandStatus,omitempty"`
	ExitCode      *int   `json:"exitCode,omitempty"`
}

type ResponseError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Outcome string `json:"outcome,omitempty"`
}

type Grant struct {
	WorkspacePath  string
	WorkspaceInfo  os.FileInfo // May be nil for interrupt with a trusted canonical workspace path.
	Generation     string
	MaxReturnMode  string
	AllowOneRepair bool
}

// DecodeRequest accepts a single object with exact, unique field names.
func DecodeRequest(data []byte) (Request, error) {
	return decodeRequest(data, "")
}

// DecodeCommand accepts the exact command JSON presented to the local operator.
// Native envelope and repair provenance fields can only come from the bridge.
func DecodeCommand(data []byte, conversationID string) (Request, error) {
	if !canonicalUUID.MatchString(conversationID) {
		return Request{}, errInvalidRequest
	}
	return decodeRequest(data, conversationID)
}

func decodeRequest(data []byte, conversationID string) (Request, error) {
	var req Request
	if len(data) > MaxRequestBytes || !utf8.Valid(data) {
		return req, errInvalidRequest
	}
	fields := map[string]any{
		"protocol":  &req.Protocol,
		"requestId": &req.RequestID, "taskId": &req.TaskID, "action": &req.Action,
		"agent": &req.Agent, "workspaceId": &req.WorkspaceID, "title": &req.Title,
		"prompt": &req.Prompt, "threadId": &req.ThreadID, "expectedTurnId": &req.ExpectedTurnID,
		"returnMode": &req.ReturnMode,
	}
	if conversationID == "" {
		fields["v"], fields["kind"], fields["conversationId"] = &req.V, &req.Kind, &req.ConversationID
		fields["previousRequestId"] = &req.PreviousRequestID
		fields["repairReceipt"] = &req.RepairReceipt
		fields["originalRequestId"] = &req.OriginalRequestID
	} else {
		req.V, req.Kind, req.ConversationID = 1, requestKind, conversationID
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	if tok, err := decoder.Token(); err != nil || tok != json.Delim('{') {
		return Request{}, errInvalidRequest
	}
	for decoder.More() {
		tok, err := decoder.Token()
		name, isString := tok.(string)
		target, ok := fields[name]
		var raw json.RawMessage
		if err != nil || !isString || !ok || decoder.Decode(&raw) != nil || bytes.Equal(raw, []byte("null")) || json.Unmarshal(raw, target) != nil {
			return Request{}, errInvalidRequest
		}
		delete(fields, name)
		// Optional wire fields must carry a value when present.
		if value, ok := target.(*string); ok && *value == "" {
			return Request{}, errInvalidRequest
		}
	}
	if _, err := decoder.Token(); err != nil {
		return Request{}, errInvalidRequest
	}
	if _, err := decoder.Token(); err != io.EOF || !req.valid() {
		return Request{}, errInvalidRequest
	}
	return req, nil
}

func (r Request) valid() bool {
	if r.V != 1 || (r.Kind != requestKind && r.Kind != inspectionKind) || r.Protocol != Protocol || r.Agent != "codex" ||
		!canonicalUUID.MatchString(r.RequestID) || !canonicalUUID.MatchString(r.TaskID) ||
		!canonicalUUID.MatchString(r.ConversationID) || !strings.HasPrefix(r.WorkspaceID, "workspace-") ||
		!canonicalUUID.MatchString(strings.TrimPrefix(r.WorkspaceID, "workspace-")) || modeRank(r.ReturnMode) < 0 ||
		!validText(r.Prompt, maxPromptBytes) || !validText(r.Title, 200) {
		return false
	}
	noThread := r.ThreadID == "" && r.ExpectedTurnID == ""
	if r.Kind == inspectionKind {
		return r.Action == "status" && r.ReturnMode == "none" && noThread && r.Title == "" && r.Prompt == "" &&
			r.PreviousRequestID == "" && r.RepairReceipt == "" && canonicalUUID.MatchString(r.OriginalRequestID) &&
			r.OriginalRequestID != r.RequestID
	}
	if r.OriginalRequestID != "" {
		return false
	}
	hasThread := providerID.MatchString(r.ThreadID) && providerID.MatchString(r.ExpectedTurnID)
	if (r.PreviousRequestID == "") != (r.RepairReceipt == "") {
		return false
	}
	if r.PreviousRequestID != "" && (r.Action != "continue" || !canonicalUUID.MatchString(r.PreviousRequestID) ||
		r.PreviousRequestID == r.RequestID || !receiptToken.MatchString(r.RepairReceipt)) {
		return false
	}
	switch r.Action {
	case "create":
		return noThread && r.Title != "" && r.Prompt != ""
	case "continue", "steer":
		return hasThread && r.Title == "" && r.Prompt != ""
	case "interrupt":
		return hasThread && r.Title == "" && r.Prompt == ""
	case "status":
		return noThread && r.Title == "" && r.Prompt == ""
	case "fork":
		return hasThread
	default:
		return false
	}
}

func validText(text string, limit int) bool {
	return len(text) <= limit && utf8.ValidString(text) && !strings.ContainsRune(text, 0) && (text == "" || strings.TrimSpace(text) != "")
}

func modeRank(mode string) int {
	switch mode {
	case "none":
		return 0
	case "summary":
		return 1
	case "full":
		return 2
	default:
		return -1
	}
}

func minMode(a, b string) string {
	if modeRank(a) < modeRank(b) {
		return a
	}
	return b
}

func (r Request) digest() [32]byte {
	data, _ := json.Marshal(r)
	return sha256.Sum256(data)
}

func (r Request) Fingerprint() string {
	digest := r.digest()
	return hex.EncodeToString(digest[:])
}

func response(id string, result *Result, failure *ResponseError) Response {
	return Response{V: 1, Kind: responseKind, Protocol: Protocol, RequestID: id, Result: result, Error: failure}
}

func failure(code, message string) *ResponseError {
	return &ResponseError{Code: code, Message: message}
}

func unknown(code, message string) *ResponseError {
	return &ResponseError{Code: code, Message: message, Outcome: "unknown"}
}
