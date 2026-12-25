package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type regressionCase struct {
	Name   string
	Args   []string
	Status int
}

func TestRegressionFixtures(t *testing.T) {
	root := filepath.Join("tests", "fixtures", "regression")
	fixtures := []regressionCase{
		{Name: "documented-port", Args: []string{".server.port"}},
		{Name: "documented-stream", Args: []string{".features[]"}},
		{Name: "enabled", Args: []string{".enabled"}},
		{Name: "identity-output-failure", Args: []string{"--output", "tlps", "."}, Status: 1},
		{Name: "name-option", Args: []string{"--name", "name", "."}},
		{Name: "output-tlps", Args: []string{"--output", "tlps", "[.features[]]"}},
		{Name: "port-query", Args: []string{".port"}},
		{Name: "raw-name", Args: []string{"--raw", ".name"}},
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			dir := filepath.Join(root, fixture.Name)
			input, err := os.ReadFile(filepath.Join(dir, "input"))
			if err != nil {
				t.Fatal(err)
			}
			wantStdout, err := os.ReadFile(filepath.Join(dir, "stdout.expected"))
			if err != nil {
				t.Fatal(err)
			}
			wantStderr, err := os.ReadFile(filepath.Join(dir, "stderr.expected"))
			if err != nil {
				t.Fatal(err)
			}
			var stdout, stderr bytes.Buffer
			status := run(fixture.Args, bytes.NewReader(input), &stdout, &stderr)
			if status != fixture.Status || !bytes.Equal(stdout.Bytes(), wantStdout) || !bytes.Equal(stderr.Bytes(), wantStderr) {
				t.Fatalf("tlps %v = (%d, %q, %q), want (%d, %q, %q)",
					fixture.Args, status, stdout.String(), stderr.String(), fixture.Status, wantStdout, wantStderr)
			}
		})
	}
}

func TestDocumentationExamples(t *testing.T) {
	if !strings.Contains(usage, "--null-input") || !strings.Contains(usage, "--schema") || !strings.Contains(usage, "--document") {
		t.Fatal("CLI help omits documented selection options")
	}
}
