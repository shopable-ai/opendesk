package appcli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"opendesk/internal/appautomation"
)

const automationUsage = "opendesk app automation list [--json]\n" +
	"       opendesk app automation call <instance-ref> <operation> (--credential-file <path> | --credential-dir <dir>) [--package <path>] [--input <path|->] [--json]\n" +
	"       opendesk app automation grant <instance-ref> --package <path> --client <id> --scopes <csv> --credential-file <path> [--json]\n" +
	"       opendesk app automation revoke <instance-ref> --package <path> --client <id> [--json]\n" +
	"       Calls to operations that require config.write must specify --package."

type automationArgs struct {
	action        string
	ref           string
	operation     string
	jsonOutput    bool
	input         string
	credential    string
	credentialDir string
	packagePath   string
	clientID      string
	scopes        string
}

func executeAutomation(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	parsed, err := parseAutomationArgs(args)
	command := "app.automation"
	if parsed.action != "" {
		command += "." + parsed.action
	}
	if err != nil {
		return automationError(stdout, stderr, containsJSONFlag(args), command,
			&errorBody{Code: "APP_CLI_USAGE", Message: err.Error(), Expected: automationUsage}, 2)
	}
	var input json.RawMessage
	if parsed.action == "call" {
		input, err = readAutomationInput(parsed.input, stdin, appautomation.MaxOperationJSON)
		if err != nil {
			return automationError(stdout, stderr, parsed.jsonOutput, command,
				&errorBody{Code: "INVALID_ARGUMENT", Message: err.Error()}, 2)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	client := appautomation.NewClient()
	var result any
	switch parsed.action {
	case "list":
		result, err = client.List(ctx)
	case "call":
		if parsed.credentialDir != "" {
			result, err = client.CallWithCredentialDir(ctx, parsed.ref, parsed.packagePath, parsed.operation, parsed.credentialDir, input)
		} else {
			result, err = client.Call(ctx, parsed.ref, parsed.packagePath, parsed.operation, parsed.credential, input)
		}
	case "grant":
		var scopes []appautomation.Scope
		for _, scope := range strings.Split(parsed.scopes, ",") {
			scopes = append(scopes, appautomation.Scope(strings.TrimSpace(scope)))
		}
		result, err = client.Grant(ctx, parsed.ref, parsed.packagePath, parsed.clientID, parsed.credential, scopes)
	case "revoke":
		err = client.Revoke(ctx, parsed.ref, parsed.packagePath, parsed.clientID)
		result = map[string]string{"clientId": parsed.clientID}
	}
	if err != nil {
		body := &errorBody{Code: "UNAVAILABLE", Message: "Script App automation is unavailable"}
		var automationErr *appautomation.Error
		if errors.As(err, &automationErr) {
			body.Code, body.Message = automationErr.Code, automationErr.Message
		}
		return automationError(stdout, stderr, parsed.jsonOutput, command, body, 1)
	}
	if parsed.jsonOutput {
		return writeJSON(stdout, envelope{OK: true, Command: command, Result: result}, 0)
	}
	enc := json.NewEncoder(stdout)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)
	if err := enc.Encode(result); err != nil {
		return 1
	}
	return 0
}

func automationError(stdout, stderr io.Writer, asJSON bool, command string, body *errorBody, code int) int {
	if asJSON {
		return writeJSON(stdout, envelope{OK: false, Command: command, Error: body}, code)
	}
	writeHumanError(stderr, body)
	return code
}

func parseAutomationArgs(args []string) (automationArgs, error) {
	var parsed automationArgs
	if len(args) == 0 {
		return parsed, errors.New("an automation action is required")
	}
	parsed.action = args[0]
	options := map[string]*string{}
	wantPositionals := 0
	switch parsed.action {
	case "list":
	case "call":
		wantPositionals = 2
		options["--package"] = &parsed.packagePath
		options["--input"] = &parsed.input
		options["--credential-file"] = &parsed.credential
		options["--credential-dir"] = &parsed.credentialDir
	case "grant", "revoke":
		wantPositionals = 1
		options["--package"] = &parsed.packagePath
		options["--client"] = &parsed.clientID
		if parsed.action == "grant" {
			options["--credential-file"] = &parsed.credential
			options["--scopes"] = &parsed.scopes
		}
	default:
		return parsed, errors.New("unknown automation action")
	}
	var positionals []string
	for i := 1; i < len(args); i++ {
		arg := args[i]
		if arg == "--json" {
			if parsed.jsonOutput {
				return parsed, errors.New("--json may be specified only once")
			}
			parsed.jsonOutput = true
			continue
		}
		if !strings.HasPrefix(arg, "-") {
			positionals = append(positionals, arg)
			continue
		}
		flag, value, inline := strings.Cut(arg, "=")
		dest := options[flag]
		if dest == nil {
			return parsed, errors.New("unknown automation option")
		}
		if *dest != "" {
			return parsed, fmt.Errorf("%s may be specified only once", flag)
		}
		if !inline && i+1 < len(args) && !strings.HasPrefix(args[i+1], "--") {
			i++
			value = args[i]
		}
		if strings.TrimSpace(value) == "" {
			return parsed, fmt.Errorf("%s requires a value", flag)
		}
		*dest = value
	}
	if len(positionals) != wantPositionals {
		return parsed, fmt.Errorf("%s requires %d positional argument(s)", parsed.action, wantPositionals)
	}
	if wantPositionals > 0 {
		parsed.ref = positionals[0]
	}
	if parsed.action == "call" {
		parsed.operation = positionals[1]
	}
	if parsed.action == "call" {
		if (parsed.credential == "" && parsed.credentialDir == "") || (parsed.credential != "" && parsed.credentialDir != "") {
			return parsed, errors.New("exactly one of --credential-file or --credential-dir is required")
		}
	}
	if parsed.action == "grant" && parsed.credential == "" {
		return parsed, errors.New("--credential-file is required")
	}
	if (parsed.action == "grant" || parsed.action == "revoke") && (parsed.packagePath == "" || parsed.clientID == "") {
		return parsed, errors.New("--package and --client are required")
	}
	if parsed.action == "grant" && parsed.scopes == "" {
		return parsed, errors.New("--scopes is required")
	}
	return parsed, nil
}

func readAutomationInput(source string, stdin io.Reader, limit int64) (json.RawMessage, error) {
	if source == "" {
		return json.RawMessage("{}"), nil
	}
	if source != "-" {
		info, err := os.Stat(source)
		if err != nil || !info.Mode().IsRegular() {
			return nil, errors.New("operation input must be a readable regular file")
		}
		file, err := os.Open(source)
		if err != nil {
			return nil, errors.New("cannot open operation input")
		}
		defer file.Close()
		stdin = file
	}
	data, err := io.ReadAll(io.LimitReader(stdin, limit+1))
	if err != nil {
		return nil, errors.New("cannot read operation input")
	}
	if int64(len(data)) > limit {
		return nil, errors.New("operation input exceeds the size limit")
	}
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' || !json.Valid(data) {
		return nil, errors.New("operation input must contain one JSON object")
	}
	return data, nil
}
