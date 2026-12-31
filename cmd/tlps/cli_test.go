package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func invoke(args []string, input string) (int, string, string) {
	var stdout, stderr bytes.Buffer
	status := run(args, strings.NewReader(input), &stdout, &stderr)
	return status, stdout.String(), stderr.String()
}

func TestArgsAndUsage(t *testing.T) {
	tests := []struct {
		args   []string
		status int
	}{
		{[]string{"--help"}, 0},
		{[]string{"--unknown"}, 2},
		{[]string{".", "a", "b"}, 2},
		{[]string{"--name", "a", "--default"}, 2},
		{[]string{"--from-file", "query", "."}, 2},
		{[]string{"--raw", "--compact"}, 2},
		{[]string{"--document"}, 2},
		{[]string{"--limit", "not-real=3"}, 2},
		{[]string{"--limit", "input-bytes=-1"}, 2},
		{[]string{"--compact", "--compact"}, 2},
	}
	for _, test := range tests {
		status, _, stderr := invoke(test.args, "")
		if status != test.status {
			t.Errorf("run(%v) status = %d, want %d; stderr=%q", test.args, status, test.status, stderr)
		}
	}
}

func TestNullInput(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--null-input", "type"}, "invalid TLPS is ignored")
	if status != 0 || stdout != "\"null\"\n" || stderr != "" {
		t.Fatalf("null query returned status=%d stdout=%q stderr=%q", status, stdout, stderr)
	}
	status, _, _ = invoke([]string{"--null-input", "--schema"}, "")
	if status != 2 {
		t.Fatalf("incompatible null selection status = %d", status)
	}
}

func TestInputSelections(t *testing.T) {
	input := "const first = 1;\nconst second = 2;\ndefault second;\n"
	tests := []struct {
		args []string
		want string
	}{
		{[]string{".first"}, "1\n"},
		{[]string{"--name", "second", "."}, "2\n"},
		{[]string{"--default", "."}, "2\n"},
		{[]string{"--schema", "length"}, "0\n"},
	}
	for _, test := range tests {
		status, stdout, stderr := invoke(test.args, input)
		if status != 0 || stdout != test.want || stderr != "" {
			t.Errorf("run(%v) = %d, %q, %q", test.args, status, stdout, stderr)
		}
	}
	path := filepath.Join(t.TempDir(), "input.tlps")
	if err := os.WriteFile(path, []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	status, stdout, stderr := invoke([]string{".first", path}, "unused")
	if status != 0 || stdout != "1\n" || stderr != "" {
		t.Fatalf("file input = %d, %q, %q", status, stdout, stderr)
	}
}

func TestFromFileAndDocument(t *testing.T) {
	dir := t.TempDir()
	queryFile := filepath.Join(dir, "query")
	if err := os.WriteFile(queryFile, []byte(".value"), 0600); err != nil {
		t.Fatal(err)
	}
	status, stdout, stderr := invoke([]string{"--from-file", queryFile}, "const value = 7;")
	if status != 0 || stdout != "7\n" || stderr != "" {
		t.Fatalf("from-file output = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"--document", "--output", "tlps"}, "const value=7;")
	if status != 0 || stdout != "const value = 7;\n" || stderr != "" {
		t.Fatalf("document output = %d, %q, %q", status, stdout, stderr)
	}
}

func TestFmtCommand(t *testing.T) {
	input := "const value=1;\n"
	want := "const value = 1;\n"

	status, stdout, stderr := invoke([]string{"fmt"}, input)
	if status != 0 || stdout != want || stderr != "" {
		t.Fatalf("fmt stdin = %d, %q, %q", status, stdout, stderr)
	}

	path := filepath.Join(t.TempDir(), "input.tlps")
	if err := os.WriteFile(path, []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	status, stdout, stderr = invoke([]string{"fmt", path}, "unused")
	if status != 0 || stdout != want || stderr != "" {
		t.Fatalf("fmt file = %d, %q, %q", status, stdout, stderr)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != input {
		t.Fatalf("fmt modified input: got %q, want %q", after, input)
	}

	status, stdout, stderr = invoke([]string{"fmt", "one.tlps", "two.tlps"}, "")
	if status != 2 || stdout != "" || !strings.Contains(stderr, "at most one PATH") {
		t.Fatalf("fmt extra arguments = %d, %q, %q", status, stdout, stderr)
	}

	dir := t.TempDir()
	documentPath := filepath.Join(dir, "fmt")
	document := "const value=1;\n"
	if err := os.WriteFile(documentPath, []byte(document), 0600); err != nil {
		t.Fatal(err)
	}
	status, stdout, stderr = invoke([]string{"--document", "--output", "tlps", filepath.Join(dir, "fmt")}, "unused")
	if status != 0 || stdout != want || stderr != "" {
		t.Fatalf("document path named fmt = %d, %q, %q", status, stdout, stderr)
	}
}

func TestExitStatusAndDiagnostics(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--exit-status", ".value"}, "const value = false;")
	if status != 1 || stdout != "false\n" || stderr != "" {
		t.Fatalf("false exit status = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{".missing"}, "not valid")
	if status != 1 || stdout != "" || !strings.HasPrefix(stderr, "tlps:") {
		t.Fatalf("input error = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"unknown"}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "tlps: query") {
		t.Fatalf("query error = %d, %q, %q", status, stdout, stderr)
	}
}

func TestSecurityBoundaries(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--limit", "input-bytes=8", "."}, "const value = 1;")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "input exceeds configured limit") {
		t.Fatalf("bounded input = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"--limit", "output-bytes=2", "."}, "const value = 123;")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "output byte limit") {
		t.Fatalf("bounded output = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"--limit", "output-bytes=4", "[1,2] | tostring"}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "tlps: query") || !strings.Contains(stderr, "output byte limit") {
		t.Fatalf("bounded tostring = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{".value | tostring"}, "const value = 1e20000;")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "tlps: query") || !strings.Contains(stderr, "value out of range") {
		t.Fatalf("bounded number diagnostic = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{".", filepath.Join(t.TempDir(), "missing.tlps")}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "no such file") || strings.Contains(stderr, "query") {
		t.Fatalf("file diagnostic = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"unknown"}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "tlps: query") {
		t.Fatalf("query diagnostic = %d, %q, %q", status, stdout, stderr)
	}
}

func TestReadBoundedMaximumLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "query")
	if err := os.WriteFile(path, []byte(".value"), 0600); err != nil {
		t.Fatal(err)
	}
	max := int64(^uint64(0) >> 1)
	data, err := readBounded(path, max)
	if err != nil || string(data) != ".value" {
		t.Fatalf("readBounded maximum limit = %q, %v", data, err)
	}
	if _, err := readBounded(path, 5); err == nil {
		t.Fatal("readBounded accepted an input above the limit")
	}
}

func TestOptionBoundaries(t *testing.T) {
	tests := []struct {
		args   []string
		status int
	}{
		{[]string{"--document", "--output", "tlps"}, 0},
		{[]string{"--schema", "--output", "tlps"}, 2},
		{[]string{"--name", "value", "--default"}, 2},
		{[]string{"--document", "--schema"}, 2},
		{[]string{"--null-input", "--document"}, 2},
		{[]string{"--raw", "--sort-keys"}, 2},
		{[]string{"--from-file", "-"}, 1},
		{[]string{"--limit", "input-bytes=1", "--limit", "input-bytes=2"}, 2},
	}
	for _, test := range tests {
		status, _, _ := invoke(test.args, "const value = 1;")
		if status != test.status {
			t.Errorf("run(%v) status = %d, want %d", test.args, status, test.status)
		}
	}
}

func TestVersion(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--version"}, "")
	for _, want := range []string{"tlps " + buildVersion, "go ", "TLPS specification " + specificationVersion, "TLPS Go API revision " + apiRevision} {
		if !strings.Contains(stdout, want) {
			t.Errorf("version missing %q: %q", want, stdout)
		}
	}
	if status != 0 || stderr != "" {
		t.Fatalf("version status=%d stderr=%q", status, stderr)
	}
}
