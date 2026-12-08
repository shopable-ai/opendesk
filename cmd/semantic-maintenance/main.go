package main

import (
	"encoding/json"
	"fmt"
	"os"

	"clawdesk/pkg/operator"
)

func main() {
	fixturesRoot := "fixtures/semantic-exec"
	if len(os.Args) > 1 && os.Args[1] != "" {
		fixturesRoot = os.Args[1]
	}

	report, err := operator.AuditSemanticFixtures(fixturesRoot)
	if err != nil {
		fmt.Fprintf(os.Stderr, "semantic maintenance audit failed: %v\n", err)
		os.Exit(1)
	}

	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(report); err != nil {
		fmt.Fprintf(os.Stderr, "encode maintenance report failed: %v\n", err)
		os.Exit(1)
	}

	if !report.Passed {
		os.Exit(2)
	}
}
