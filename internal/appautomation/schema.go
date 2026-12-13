package appautomation

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"unicode"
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
		if err := ValidateOperationMetadata(op); err != nil {
			return nil, fmt.Errorf("%s metadata: %w", op.Name, err)
		}
		input, err := compileSchema(op.InputSchema)
		if err != nil {
			return nil, fmt.Errorf("%s input schema: %w", op.Name, err)
		}
		output, err := compileSchema(op.OutputSchema)
		if err != nil {
			return nil, fmt.Errorf("%s output schema: %w", op.Name, err)
		}
		for i, example := range op.Examples {
			if !validJSON(input, example.Input) {
				return nil, fmt.Errorf("%s example %d input does not match inputSchema", op.Name, i)
			}
			if len(example.Output) > 0 && !validJSON(output, example.Output) {
				return nil, fmt.Errorf("%s example %d output does not match outputSchema", op.Name, i)
			}
		}
		out[op.Name] = contract{op, input, output}
	}
	return out, nil
}

// ValidateOperationMetadata validates optional self-description fields on an Operation.
func ValidateOperationMetadata(op Operation) error {
	if op.Description != "" {
		if err := validateMetadataText("description", op.Description, maxOperationDescriptionBytes, true); err != nil {
			return err
		}
	}
	if op.Annotations != nil {
		a := op.Annotations
		if a.ReadOnlyHint == nil && a.DestructiveHint == nil && a.IdempotentHint == nil && a.OpenWorldHint == nil {
			return fmt.Errorf("annotations must specify at least one hint")
		}
	}
	if op.Examples != nil {
		if len(op.Examples) == 0 || len(op.Examples) > maxOperationExamples {
			return fmt.Errorf("examples must contain 1 to %d entries", maxOperationExamples)
		}
		encoded, err := json.Marshal(op.Examples)
		if err != nil {
			return fmt.Errorf("examples must be valid JSON")
		}
		if len(encoded) > maxOperationExamplesBytes {
			return fmt.Errorf("examples exceed %d bytes", maxOperationExamplesBytes)
		}
		for i, example := range op.Examples {
			if example.Name != "" {
				if err := validateMetadataText(fmt.Sprintf("example %d name", i), example.Name, maxOperationExampleNameBytes, false); err != nil {
					return err
				}
			}
			if example.Description != "" {
				if err := validateMetadataText(fmt.Sprintf("example %d description", i), example.Description, maxOperationExampleDescBytes, true); err != nil {
					return err
				}
			}
			if err := ValidateOperationJSON(example.Input); err != nil || !bytes.HasPrefix(bytes.TrimSpace(example.Input), []byte("{")) {
				return fmt.Errorf("example %d input must be a valid JSON object", i)
			}
			if len(example.Output) > 0 {
				if err := ValidateOperationJSON(example.Output); err != nil {
					return fmt.Errorf("example %d output must be valid JSON", i)
				}
			}
		}
	}
	return nil
}

func validateMetadataText(field, value string, maxBytes int, allowNewline bool) error {
	if !utf8.ValidString(value) {
		return fmt.Errorf("%s must use valid UTF-8", field)
	}
	if len(value) > maxBytes {
		return fmt.Errorf("%s exceeds %d bytes", field, maxBytes)
	}
	if strings.TrimSpace(value) == "" {
		return fmt.Errorf("%s cannot be blank", field)
	}
	for _, r := range value {
		if r == 0 || r == 0x7f {
			return fmt.Errorf("%s contains disallowed control characters", field)
		}
		if unicode.IsControl(r) {
			if allowNewline && (r == '\n' || r == '\r' || r == '\t') {
				continue
			}
			return fmt.Errorf("%s contains disallowed control characters", field)
		}
	}
	return nil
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
