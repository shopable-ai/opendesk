// Package appautomation connects local clients to registered operations in a live Script App.
package appautomation

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"regexp"
	"strings"
	"time"
)

const (
	protocolVersion = 1
	maxFrame        = 4 << 20
	// MaxOperationJSON bounds each operation input and output independently.
	MaxOperationJSON             = 512 << 10
	maxOperations                = 64
	maxOperationDescriptionBytes = 1024
	maxOperationExamples         = 8
	maxOperationExampleNameBytes = 128
	maxOperationExampleDescBytes = 512
	maxOperationExamplesBytes    = 16 << 10
	requestTimeout               = 30 * time.Second
)

type Scope string

const (
	ScopeMetadataRead Scope = "metadata.read"
	ScopeContentRead  Scope = "content.read"
	ScopeConfigWrite  Scope = "config.write"
)

type Identity struct {
	PackageID          string `json:"packageId"`
	PackagePath        string `json:"packagePath"`
	PackageVersion     string `json:"packageVersion"`
	PackageFingerprint string `json:"packageFingerprint"`
	RuntimePath        string `json:"runtimePath"`
	RuntimeVersion     string `json:"runtimeVersion"`
	RuntimeFingerprint string `json:"runtimeFingerprint"`
	PID                int    `json:"pid"`
	ProcessStart       int64  `json:"processStart,string"`
	Generation         string `json:"generation"`
	LibraryPath        string `json:"libraryPath"`
}

type OperationAnnotations struct {
	ReadOnlyHint    *bool `json:"readOnlyHint,omitempty"`
	DestructiveHint *bool `json:"destructiveHint,omitempty"`
	IdempotentHint  *bool `json:"idempotentHint,omitempty"`
	OpenWorldHint   *bool `json:"openWorldHint,omitempty"`
}

func (a *OperationAnnotations) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		return errors.New("annotations must be an object")
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &raw); err != nil {
		return err
	}
	for k, v := range raw {
		if bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return fmt.Errorf("annotation %s must be a boolean", k)
		}
	}
	type alias struct {
		ReadOnlyHint    *bool `json:"readOnlyHint,omitempty"`
		DestructiveHint *bool `json:"destructiveHint,omitempty"`
		IdempotentHint  *bool `json:"idempotentHint,omitempty"`
		OpenWorldHint   *bool `json:"openWorldHint,omitempty"`
	}
	var decoded alias
	if err := decodeStrict(trimmed, &decoded); err != nil {
		return err
	}
	*a = OperationAnnotations(decoded)
	return nil
}

type OperationExample struct {
	Name        string          `json:"name,omitempty"`
	Description string          `json:"description,omitempty"`
	Input       json.RawMessage `json:"input"`
	Output      json.RawMessage `json:"output,omitempty"`
}

func (e *OperationExample) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		return errors.New("operation example must be an object")
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &raw); err != nil {
		return err
	}
	for _, k := range []string{"name", "description", "input", "output"} {
		if v, ok := raw[k]; ok && bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return fmt.Errorf("example %s cannot be null", k)
		}
	}
	if _, hasInput := raw["input"]; !hasInput {
		return errors.New("example input is required")
	}
	type alias struct {
		Name        string          `json:"name,omitempty"`
		Description string          `json:"description,omitempty"`
		Input       json.RawMessage `json:"input"`
		Output      json.RawMessage `json:"output,omitempty"`
	}
	var decoded alias
	if err := decodeStrict(trimmed, &decoded); err != nil {
		return err
	}
	if n, ok := raw["name"]; ok && strings.TrimSpace(decoded.Name) == "" && len(n) > 0 {
		return errors.New("example name cannot be empty")
	}
	if d, ok := raw["description"]; ok && strings.TrimSpace(decoded.Description) == "" && len(d) > 0 {
		return errors.New("example description cannot be empty")
	}
	*e = OperationExample(decoded)
	return nil
}

type Operation struct {
	Name         string                `json:"name"`
	Version      int                   `json:"version"`
	Description  string                `json:"description,omitempty"`
	Annotations  *OperationAnnotations `json:"annotations,omitempty"`
	Examples     []OperationExample    `json:"examples,omitempty"`
	InputSchema  json.RawMessage       `json:"inputSchema"`
	OutputSchema json.RawMessage       `json:"outputSchema"`
	Scopes       []Scope               `json:"scopes"`
}

func (o *Operation) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		return errors.New("operation must be an object")
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &raw); err != nil {
		return err
	}
	for _, k := range []string{"description", "annotations", "examples"} {
		if v, ok := raw[k]; ok && bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return fmt.Errorf("operation %s cannot be null", k)
		}
	}
	type alias struct {
		Name         string                `json:"name"`
		Version      int                   `json:"version"`
		Description  string                `json:"description,omitempty"`
		Annotations  *OperationAnnotations `json:"annotations,omitempty"`
		Examples     []OperationExample    `json:"examples,omitempty"`
		InputSchema  json.RawMessage       `json:"inputSchema"`
		OutputSchema json.RawMessage       `json:"outputSchema"`
		Scopes       []Scope               `json:"scopes"`
	}
	var decoded alias
	if err := decodeStrict(trimmed, &decoded); err != nil {
		return err
	}
	if _, hasDesc := raw["description"]; hasDesc && strings.TrimSpace(decoded.Description) == "" {
		return errors.New("operation description cannot be empty")
	}
	*o = Operation(decoded)
	return nil
}

type Instance struct {
	Ref string `json:"ref"`
	Identity
	Operations []Operation `json:"operations"`
}

type Grant struct {
	ClientID string  `json:"clientId"`
	GrantID  string  `json:"grantId"`
	Scopes   []Scope `json:"scopes"`
}

type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	cause   error
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }
func (e *Error) Unwrap() error { return e.cause }

func failure(code, message string) *Error { return &Error{Code: code, Message: message} }

var (
	namePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_.-]{0,95}$`)
	refPattern  = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

func validScopes(scopes []Scope) bool {
	if len(scopes) == 0 || len(scopes) > 3 {
		return false
	}
	seen := make(map[Scope]bool, len(scopes))
	for _, scope := range scopes {
		if seen[scope] || (scope != ScopeMetadataRead && scope != ScopeContentRead && scope != ScopeConfigWrite) {
			return false
		}
		seen[scope] = true
	}
	return true
}

func NewID() string { return hex.EncodeToString(randBytes(16)) }

func randBytes(n int) []byte {
	data := make([]byte, n)
	rand.Read(data)
	return data
}

type request struct {
	Protocol            int             `json:"protocol"`
	Control             *control        `json:"control,omitempty"`
	Target              Identity        `json:"target"`
	ExpectedPackagePath string          `json:"expectedPackagePath,omitempty"`
	Operation           string          `json:"operation,omitempty"`
	Version             int             `json:"version,omitempty"`
	Credential          *credential     `json:"credential,omitempty"`
	Input               json.RawMessage `json:"input,omitempty"`
}

type control struct {
	Action              string  `json:"action"`
	ExpectedPackagePath string  `json:"expectedPackagePath"`
	ClientID            string  `json:"clientId"`
	CredentialFile      string  `json:"credentialFile,omitempty"`
	Scopes              []Scope `json:"scopes,omitempty"`
}

type response struct {
	Protocol int             `json:"protocol"`
	Grant    *Grant          `json:"grant,omitempty"`
	Instance *Instance       `json:"instance,omitempty"`
	Result   json.RawMessage `json:"result,omitempty"`
	Error    *Error          `json:"error,omitempty"`
}

func readFrame(r io.Reader, dest any) error {
	var size uint32
	if err := binary.Read(r, binary.BigEndian, &size); err != nil {
		return err
	}
	if size == 0 || size > maxFrame {
		return errors.New("invalid frame length")
	}
	data := make([]byte, size)
	if _, err := io.ReadFull(r, data); err != nil {
		return err
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if err := checkFrameFields(dec, reflect.TypeOf(dest)); err != nil {
		return err
	}
	return decodeStrict(data, dest)
}

// Check exact JSON tags before decoding into structs. Untagged embedded
// structs contribute their tagged fields, and RawMessage values stay opaque.
func checkFrameFields(dec *json.Decoder, typ reflect.Type) error {
	for typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	var opening json.Delim
	switch {
	case typ.Kind() == reflect.Struct:
		opening = '{'
	case typ.Kind() == reflect.Slice && typ.Elem().Kind() == reflect.Struct:
		opening = '['
	default:
		return dec.Decode(new(json.RawMessage))
	}
	token, err := dec.Token()
	if err != nil || token == nil {
		return err
	}
	if token != opening {
		return errors.New("invalid native JSON container")
	}
	if opening == '[' {
		for dec.More() {
			if err := checkFrameFields(dec, typ.Elem()); err != nil {
				return err
			}
		}
	} else {
		fields := make(map[string]reflect.Type)
		for _, field := range reflect.VisibleFields(typ) {
			name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
			if field.IsExported() && name != "" && name != "-" {
				fields[name] = field.Type
			}
		}
		for dec.More() {
			key, err := dec.Token()
			if err != nil {
				return err
			}
			name, ok := key.(string)
			if !ok || fields[name] == nil {
				return errors.New("unknown or duplicate native JSON field")
			}
			fieldType := fields[name]
			delete(fields, name)
			if err := checkFrameFields(dec, fieldType); err != nil {
				return err
			}
		}
	}
	_, err = dec.Token()
	return err
}

func writeFrame(w io.Writer, value any) error {
	frame, err := encodeFrame(value)
	if err != nil {
		return err
	}
	return writeFully(w, frame)
}

func encodeFrame(value any) ([]byte, error) {
	var buffer bytes.Buffer
	enc := json.NewEncoder(&buffer)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(value); err != nil {
		return nil, err
	}
	data := buffer.Bytes()
	if len(data) > maxFrame {
		return nil, errors.New("frame is too large")
	}
	return append(binary.BigEndian.AppendUint32(make([]byte, 0, 4+len(data)), uint32(len(data))), data...), nil
}

func writeFully(w io.Writer, data []byte) error {
	n, err := w.Write(data)
	if err == nil && n != len(data) {
		return io.ErrShortWrite
	}
	return err
}

func decodeStrict(data []byte, dest any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dest); err != nil {
		return err
	}
	if dec.Decode(new(any)) != io.EOF {
		return errors.New("trailing JSON")
	}
	return nil
}
