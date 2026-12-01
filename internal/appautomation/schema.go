package appautomation

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

type contract struct {
	Operation
	input, output *jsonschema.Schema
}

func compileOperations(ops []Operation) (map[string]contract, error) {
	if len(ops) == 0 || len(ops) > maxOperations {
		return nil, fmt.Errorf("expected 1 to %d operations", maxOperations)
	}
	out := make(map[string]contract, len(ops))
	for _, op := range ops {
		if !namePattern.MatchString(op.Name) || op.Version < 1 || !validScopes(op.Scopes) {
			return nil, fmt.Errorf("invalid operation name, version, or scopes")
		}
		if _, exists := out[op.Name]; exists {
			return nil, fmt.Errorf("duplicate operation %s", op.Name)
		}
		input, err := compileSchema(op.InputSchema)
		if err != nil {
			return nil, fmt.Errorf("%s input schema: %w", op.Name, err)
		}
		output, err := compileSchema(op.OutputSchema)
		if err != nil {
			return nil, fmt.Errorf("%s output schema: %w", op.Name, err)
		}
		out[op.Name] = contract{op, input, output}
	}
	return out, nil
}

type localSchemasOnly struct{}

func (localSchemasOnly) Load(string) (any, error) {
	return nil, fmt.Errorf("external schema resources are disabled")
}

func compileSchema(data json.RawMessage) (*jsonschema.Schema, error) {
	if len(data) > 32<<10 {
		return nil, fmt.Errorf("schema is too large")
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if _, ok := doc.(map[string]any); !ok {
		return nil, fmt.Errorf("schema must be a JSON object")
	}
	compiler := jsonschema.NewCompiler()
	compiler.UseLoader(localSchemasOnly{})
	const id = "https://opendesk.invalid/script-app/operation.json"
	if err := compiler.AddResource(id, doc); err != nil {
		return nil, err
	}
	return compiler.Compile(id)
}

func validJSON(schema *jsonschema.Schema, data json.RawMessage) bool {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	return err == nil && schema.Validate(doc) == nil
}

// ValidateOperationJSON checks size, JSON syntax and duplicate keys before
// schema validation. It does not transform the caller's JSON.
func ValidateOperationJSON(data json.RawMessage) error {
	if len(data) == 0 || len(data) > MaxOperationJSON {
		return failure("INVALID_ARGUMENT", "operation JSON must be 1 to 524288 bytes")
	}
	if !utf8.Valid(data) {
		return failure("INVALID_ARGUMENT", "operation JSON must use UTF-8")
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := scanJSON(dec, 0); err != nil {
		return failure("INVALID_ARGUMENT", "operation JSON is malformed, too deeply nested, or has duplicate keys")
	}
	if _, err := dec.Token(); err != io.EOF {
		return failure("INVALID_ARGUMENT", "operation JSON must have one value")
	}
	return nil
}

func scanJSON(dec *json.Decoder, depth int) error {
	if depth > 64 {
		return fmt.Errorf("JSON depth limit")
	}
	token, err := dec.Token()
	if err != nil {
		return err
	}
	delimiter, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	var keys map[string]bool
	if delimiter == '{' {
		keys = map[string]bool{}
	}
	for dec.More() {
		if keys != nil {
			key, err := dec.Token()
			if err != nil {
				return err
			}
			name, ok := key.(string)
			if !ok || keys[name] {
				return fmt.Errorf("invalid or duplicate JSON key")
			}
			keys[name] = true
		}
		if err := scanJSON(dec, depth+1); err != nil {
			return err
		}
	}
	_, err = dec.Token()
	return err
}
