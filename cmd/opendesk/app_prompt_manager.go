package main

// Set by the standalone builder. Other App Mode builds retain native management.
var bundledPromptManagerSigningLeaf string

type promptManagerOwner struct {
	entry        []byte
	sources      map[string]string
	libraryPath  string
	uiHostPath   string
	verifyUIHost func(string, int) error
}
