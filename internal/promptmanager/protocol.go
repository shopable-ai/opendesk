package promptmanager

import (
	"bytes"
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"slices"
	"unicode/utf8"
)

type permission uint8

const (
	public permission = iota
	read
	write
)

var operations = map[string]permission{
	"hello": public, "apply": public, "redeem": public, "cancelPairing": public,
	"status": read, "end": read, "snapshot": read, "export": read,
	"mutate": write, "preview": write, "draft": write, "checkpoint": write, "discard": write,
	"reconcile":    write,
	"presentation": read, "refreshPresentation": read,
}

var capabilities = slices.Sorted(maps.Keys(operations))

const maxImportBytes = 256 << 10

func bodyLimit(op string) int64 {
	switch op {
	case "preview":
		return 6*maxImportBytes + 4096 // worst-case JSON escaping around the text
	case "mutate", "checkpoint":
		return 64 << 10
	default:
		return 4096
	}
}

type object map[string]json.RawMessage
type schema map[string]func(json.RawMessage) bool

var editorFields = schema{"body": stringValue, "label": stringValue, "name": stringValue, "enabled": booleanValue}

var fixedInputs = map[string]schema{
	"redeem":        {"challenge": stringValue},
	"cancelPairing": {"challenge": stringValue},
	"preview":       {"revision": revisionValue, "text": importText},
	"reconcile":     {"operationId": nonemptyString},
}

var actions = map[string]schema{
	"create": editorFields,
	"edit":   withFields(editorFields, schema{"id": nonemptyString}),
	"enable": {"id": nonemptyString, "enabled": booleanValue},
	"order":  {"ids": idArray},
	"delete": {"id": nonemptyString, "confirmed": trueValue},
	"import": {"previewId": nonemptyString},
}

var mutationFields = schema{"operationId": nonemptyString, "revision": revisionValue, "action": nonemptyString}
var checkpointFields = withFields(editorFields, schema{"id": nullableID, "revision": revisionValue})
var checkpointWithBasis = withFields(checkpointFields, schema{"basis": nullableDigest})

func withFields(a, b schema) schema {
	out := make(schema, len(a)+len(b))
	for key, validate := range a {
		out[key] = validate
	}
	for key, validate := range b {
		out[key] = validate
	}
	return out
}

func validatedObject(op string, body []byte) (object, bool) {
	fields, ok := parseObject(body)
	if !ok {
		return nil, false
	}
	switch op {
	case "mutate":
		var action string
		if json.Unmarshal(fields["action"], &action) != nil {
			return nil, false
		}
		if action == "prepare" {
			return fields, matches(fields, schema{"action": nonemptyString})
		}
		if actions[action] == nil {
			return nil, false
		}
		return fields, matches(fields, withFields(mutationFields, actions[action]))
	case "checkpoint":
		return fields, matches(fields, checkpointFields) || matches(fields, checkpointWithBasis)
	default:
		return fields, matches(fields, fixedInputs[op])
	}
}

// Do not accept duplicate keys (including escaped spellings), leading/trailing
// non-JSON, case-insensitive field aliases, invalid UTF-8, arrays or null roots.
func parseObject(body []byte) (object, bool) {
	if !utf8.Valid(body) {
		return nil, false
	}
	d := json.NewDecoder(bytes.NewReader(body))
	first, err := d.Token()
	if err != nil || first != json.Delim('{') {
		return nil, false
	}
	fields := make(object)
	for d.More() {
		if len(fields) >= 16 {
			return nil, false
		}
		token, err := d.Token()
		key, ok := token.(string)
		if err != nil || !ok || fields[key] != nil {
			return nil, false
		}
		var value json.RawMessage
		if d.Decode(&value) != nil {
			return nil, false
		}
		fields[key] = value
	}
	if end, err := d.Token(); err != nil || end != json.Delim('}') {
		return nil, false
	}
	if _, err := d.Token(); err != io.EOF {
		return nil, false
	}
	return fields, true
}

func matches(fields object, expected schema) bool {
	if len(fields) != len(expected) {
		return false
	}
	for key, valid := range expected {
		if !valid(fields[key]) {
			return false
		}
	}
	return true
}

func asString(b json.RawMessage) (string, bool) {
	var value string
	ok := len(b) != 0 && b[0] == '"' && json.Unmarshal(b, &value) == nil
	return value, ok
}

func stringValue(b json.RawMessage) bool { _, ok := asString(b); return ok }
func nonemptyString(b json.RawMessage) bool {
	value, ok := asString(b)
	return ok && value != ""
}
func booleanValue(b json.RawMessage) bool { return trueValue(b) || string(b) == "false" }
func trueValue(b json.RawMessage) bool    { return string(b) == "true" }
func nullableID(b json.RawMessage) bool   { return string(b) == "null" || nonemptyString(b) }
func nullableDigest(b json.RawMessage) bool {
	if string(b) == "null" {
		return true
	}
	value, ok := asString(b)
	if !ok || len(value) != 64 {
		return false
	}
	for _, c := range value {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}
func revisionValue(b json.RawMessage) bool {
	var value uint64
	return len(b) > 0 && b[0] >= '0' && b[0] <= '9' && json.Unmarshal(b, &value) == nil && value <= 1<<53-1
}
func idArray(b json.RawMessage) bool {
	var ids []json.RawMessage
	if len(b) == 0 || b[0] != '[' || json.Unmarshal(b, &ids) != nil || len(ids) > 80 {
		return false
	}
	for _, id := range ids {
		if !nonemptyString(id) {
			return false
		}
	}
	return true
}
func importText(b json.RawMessage) bool {
	value, ok := asString(b)
	return ok && len(value) <= maxImportBytes
}

// The host verifies release data and owns fallback/version policy. This
// separate boundary keeps unexpected fields out of browser presentation
// replies and does not pass raw upstream error data through.
func validatePresentation(res Result) Result {
	bad := reject(http.StatusBadGateway, "PRESENTATION_INVALID")
	if (res.Status != 0 && res.Status != http.StatusOK) || res.Body["ok"] == false {
		return bad
	}
	encoded, err := json.Marshal(res.Body)
	if err != nil || len(encoded) > 8192 {
		return bad
	}
	fields, ok := parseObject(encoded)
	if !ok || !revisionValue(fields["version"]) || !boundedString(fields["status"], 64) {
		return bad
	}
	if flag, present := fields["ok"]; present && !trueValue(flag) {
		return bad
	}
	for key := range fields {
		switch key {
		case "version", "status", "notice", "locales", "ok":
		default:
			return bad
		}
	}
	if notice := fields["notice"]; string(notice) != "null" {
		parts, ok := parseObject(notice)
		if !ok || len(parts) != 2 || !boundedString(parts["title"], 240) || !boundedString(parts["text"], 1600) {
			return bad
		}
	}
	locales, ok := parseObject(fields["locales"])
	if !ok {
		return bad
	}
	for locale, dictionary := range locales {
		if locale != "zh-CN" && locale != "en-US" {
			return bad
		}
		keys, ok := parseObject(dictionary)
		if !ok {
			return bad
		}
		for key, value := range keys {
			if (key != "heading" && key != "subtitle") || !boundedString(value, 512) {
				return bad
			}
		}
	}
	// Send the same bytes that were checked; don't marshal a custom backend
	// value a second time when serializing the result.
	body := make(map[string]any, len(fields))
	for key, value := range fields {
		if key != "ok" {
			body[key] = value
		}
	}
	return success(body)
}

func boundedString(raw json.RawMessage, maxBytes int) bool {
	s, ok := asString(raw)
	return ok && len(s) <= maxBytes
}
