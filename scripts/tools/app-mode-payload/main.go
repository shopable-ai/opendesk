package main

import (
	"flag"
	"fmt"
	"os"

	"opendesk/internal/appmodepayload"
)

func main() {
	source := flag.String("source", "", "App Mode source package directory")
	destination := flag.String("destination", "", "release staging destination")
	target := flag.String("target", "", "validate the release platform: windows or macos")
	flag.Parse()
	if flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "unexpected positional arguments")
		os.Exit(2)
	}
	stage := appmodepayload.Stage
	if *target != "" {
		stage = func(src, dst string) (appmodepayload.Result, error) {
			return appmodepayload.StageForTarget(src, dst, *target)
		}
	}
	result, err := stage(*source, *destination)
	if err != nil {
		fmt.Fprintf(os.Stderr, "stage App Mode payload: %v\n", err)
		os.Exit(1)
	}
	mode := "full-package"
	if result.PolicyApplied {
		mode = "release-policy"
	}
	fmt.Printf("Staged App Mode payload (%s, %d files): %s\n", mode, len(result.Files), *destination)
}
