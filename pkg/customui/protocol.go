package customui

import (
	"encoding/json"
	"fmt"
	"time"
)

const (
	protocolKindHello    = "hello"
	protocolKindRequest  = "request"
	protocolKindResponse = "response"
	protocolKindEvent    = "event"
)

type protocolFrame struct {
	Version      string                `json:"version"`
	Kind         string                `json:"kind"`
	RequestID    string                `json:"requestId,omitempty"`
	SessionID    string                `json:"sessionId,omitempty"`
	WindowID     string                `json:"windowId,omitempty"`
	Operation    string                `json:"operation,omitempty"`
	Payload      json.RawMessage       `json:"payload,omitempty"`
	OK           bool                  `json:"ok,omitempty"`
	Result       json.RawMessage       `json:"result,omitempty"`
	Error        *protocolError        `json:"error,omitempty"`
	Event        *Event                `json:"event,omitempty"`
	Capabilities *protocolCapabilities `json:"capabilities,omitempty"`
}

type protocolCapabilities struct {
	RevocableShow       bool   `json:"revocableShow,omitempty"`
	DynamicChrome       bool   `json:"dynamicChrome,omitempty"`
	TrustedWindow       bool   `json:"trustedWindow"`
	TrustedWindowReason string `json:"trustedWindowReason,omitempty"`
}

type protocolError struct {
	Code       string `json:"code"`
	Message    string `json:"message"`
	Operation  string `json:"operation,omitempty"`
	WindowID   string `json:"windowId,omitempty"`
	TargetID   string `json:"targetId,omitempty"`
	Capability string `json:"capability,omitempty"`
}

func (event *Event) UnmarshalJSON(data []byte) error {
	type eventAlias Event
	alias := eventAlias(*event)
	wire := struct {
		*eventAlias
		Timestamp string          `json:"timestamp"`
		Value     json.RawMessage `json:"value"`
	}{eventAlias: &alias}
	if err := json.Unmarshal(data, &wire); err != nil {
		return err
	}
	if alias.Type == "message" {
		if err := ValidateTrustedJSON(wire.Value); err != nil {
			return fmt.Errorf("invalid trusted message event: %w", err)
		}
	}
	if wire.Value != nil {
		if err := json.Unmarshal(wire.Value, &alias.Value); err != nil {
			return err
		}
	}
	if wire.Timestamp != "" {
		timestamp, err := time.Parse(time.RFC3339Nano, wire.Timestamp)
		if err != nil {
			return fmt.Errorf("parse custom UI event timestamp: %w", err)
		}
		alias.Timestamp = timestamp
	}
	*event = Event(alias)
	return nil
}

func protocolFailure(err error) *protocolError {
	if err == nil {
		return nil
	}
	if uiErr, ok := err.(*Error); ok {
		message := uiErr.Message
		if uiErr.Cause != nil {
			message += ": " + uiErr.Cause.Error()
		}
		return &protocolError{
			Code: uiErr.Code, Message: message, Operation: uiErr.Operation,
			WindowID: uiErr.WindowID, TargetID: uiErr.TargetID, Capability: uiErr.Capability,
		}
	}
	return &protocolError{Code: CodeDriverFailure, Message: err.Error()}
}

func (e *protocolError) asError() error {
	if e == nil {
		return nil
	}
	return &Error{
		Code: e.Code, Message: e.Message, Operation: e.Operation,
		WindowID: e.WindowID, TargetID: e.TargetID, Capability: e.Capability,
	}
}

func marshalPayload(value any) (json.RawMessage, error) {
	if value == nil {
		return nil, nil
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil, fmt.Errorf("marshal custom UI protocol payload: %w", err)
	}
	return data, nil
}

// Preserve JSON null for trusted messages without changing legacy event shapes.
func (event Event) MarshalJSON() ([]byte, error) {
	type alias Event
	if event.Type == "message" {
		return json.Marshal(struct {
			alias
			Value any `json:"value"`
		}{alias(event), event.Value})
	}
	return json.Marshal(alias(event))
}
