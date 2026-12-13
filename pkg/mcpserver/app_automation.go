package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"

	"opendesk/internal/appautomation"
)

const (
	appAutomationList = "tm_app_automation_list"
	appAutomationCall = "tm_app_automation_call"
)

type AppAutomationBackend interface {
	List(context.Context) ([]appautomation.Instance, error)
	Call(ctx context.Context, ref, expectedPackagePath, operation string, input json.RawMessage) (json.RawMessage, error)
}

func NewAppAutomationServer(backend AppAutomationBackend) *Server {
	object := func(properties map[string]any, required ...string) map[string]any {
		schema := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	return &Server{
		protocolVersion: LatestProtocolVersion,
		appAutomation:   backend,
		tools: map[string]Tool{
			appAutomationList: {
				Name:        appAutomationList,
				Description: "Discover running local Script Apps and the versioned schemas, descriptions, annotations, and examples of their registered operations.",
				InputSchema: object(map[string]any{}),
				Annotations: &ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true},
			},
			appAutomationCall: {
				Name:        appAutomationCall,
				Description: "Call an explicitly selected live Script App operation with the local client's grant. Use the operation schema and examples returned by discovery. Supply the intended expectedPackagePath for any operation registered with config.write.",
				InputSchema: object(map[string]any{
					"instanceRef": map[string]any{"type": "string", "pattern": "^[0-9a-f]{32}$"},
					"operation":   map[string]any{"type": "string", "maxLength": 96},
					"input":       map[string]any{"type": "object"},
					"expectedPackagePath": map[string]any{"type": "string", "minLength": 1,
						"description": "Intended Script App package path. Required for config.write operations and verified when supplied for reads."},
				}, "instanceRef", "operation", "input"),
				Annotations: &ToolAnnotations{DestructiveHint: true},
			},
		},
	}
}

// Decode the adapter fields without normalizing the operation's JSON input.
// The host validates that raw input against the registered operation schema.
func appAutomationFields(raw json.RawMessage, allowed ...string) (map[string]json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if opening, err := dec.Token(); err != nil || opening != json.Delim('{') {
		return nil, false
	}
	fields := make(map[string]json.RawMessage, len(allowed))
	for dec.More() {
		token, err := dec.Token()
		name, named := token.(string)
		if err != nil || !named || fields[name] != nil || !containsSchemaString(allowed, name) {
			return nil, false
		}
		var value json.RawMessage
		if dec.Decode(&value) != nil {
			return nil, false
		}
		fields[name] = value
	}
	if closing, err := dec.Token(); err != nil || closing != json.Delim('}') || dec.Decode(new(any)) != io.EOF {
		return nil, false
	}
	return fields, true
}

func (s *Server) handleAppAutomationCall(req Request) Response {
	params, ok := appAutomationFields(req.Params, "name", "arguments", "_meta")
	var name string
	if !ok || json.Unmarshal(params["name"], &name) != nil || (params["_meta"] != nil && !isJSONObject(params["_meta"])) {
		return s.errorResponse(req.ID, ErrCodeInvalidParams, "expected tool name and arguments", nil)
	}
	var payload any
	var err error
	switch name {
	case appAutomationList:
		if params["arguments"] != nil {
			if _, ok := appAutomationFields(params["arguments"]); !ok {
				return s.errorResponse(req.ID, ErrCodeInvalidParams, "discovery accepts an empty object", nil)
			}
		}
		var instances []appautomation.Instance
		instances, err = s.appAutomation.List(context.Background())
		if err == nil {
			err = validateDiscoveredMetadata(instances)
		}
		if err == nil {
			payload = instances
		}
	case appAutomationCall:
		args, fieldsOK := appAutomationFields(params["arguments"], "instanceRef", "expectedPackagePath", "operation", "input")
		var ref, operation string
		if !fieldsOK || json.Unmarshal(args["instanceRef"], &ref) != nil || ref == "" ||
			json.Unmarshal(args["operation"], &operation) != nil || operation == "" || !isJSONObject(args["input"]) {
			return s.errorResponse(req.ID, ErrCodeInvalidParams, "expected instanceRef, operation and object input", nil)
		}
		var expectedPackagePath string
		if raw := args["expectedPackagePath"]; raw != nil {
			if json.Unmarshal(raw, &expectedPackagePath) != nil || expectedPackagePath == "" {
				return s.errorResponse(req.ID, ErrCodeInvalidParams, "expectedPackagePath must be a nonempty string", nil)
			}
		}
		payload, err = s.appAutomation.Call(context.Background(), ref, expectedPackagePath, operation, args["input"])
	default:
		return s.errorResponse(req.ID, ErrCodeInvalidParams, "tool not found", nil)
	}

	result := map[string]any{"ok": err == nil, "result": payload}
	if err != nil {
		var automationError *appautomation.Error
		if !errors.As(err, &automationError) {
			automationError = &appautomation.Error{Code: "UNAVAILABLE", Message: "Script App automation is unavailable"}
		}
		result = map[string]any{"ok": false, "error": automationError}
	}
	encoded, encodeErr := encodeAppAutomationJSON(result)
	if encodeErr != nil {
		return s.errorResponse(req.ID, ErrCodeInternal, "failed to encode Script App result", nil)
	}
	return s.resultResponse(req.ID, map[string]any{
		"content": []map[string]string{{"type": "text", "text": string(bytes.TrimSuffix(encoded, []byte{'\n'}))}},
		"isError": err != nil,
	})
}

// Plain JSON over stdio does not need HTML escaping. Use the same policy for
// the tool text, its container, and the JSON-RPC frame that goes on the wire.
func encodeAppAutomationJSON(value any) ([]byte, error) {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	err := encoder.Encode(value)
	return buffer.Bytes(), err
}

func (s *Server) writeAppAutomationResponse(out io.Writer, response Response) error {
	frame, err := encodeAppAutomationJSON(response)
	if err != nil {
		return err
	}
	if len(frame) > maxMCPFrameBytes {
		fallback := s.resultResponse(response.ID, map[string]any{
			"content": []map[string]string{{"type": "text", "text": "Script App result exceeds the MCP frame limit. For a submitted write, query status with the original request ID."}},
			"isError": true,
		})
		frame, err = encodeAppAutomationJSON(fallback)
		if err != nil {
			return err
		}
		if len(frame) > maxMCPFrameBytes {
			frame, err = encodeAppAutomationJSON(s.errorResponse(nil, ErrCodeInternal, "response exceeds MCP frame limit", nil))
			if err != nil {
				return err
			}
		}
	}
	_, err = bytes.NewReader(frame).WriteTo(out)
	return err
}

func validateDiscoveredMetadata(instances []appautomation.Instance) error {
	for _, instance := range instances {
		for _, op := range instance.Operations {
			if err := appautomation.ValidateOperationMetadata(op); err != nil {
				return &appautomation.Error{Code: "INVALID_RESPONSE", Message: "Script App operation metadata is invalid"}
			}
		}
	}
	return nil
}
