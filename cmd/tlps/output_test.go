package main

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
)

type failedWriter struct{}

func (failedWriter) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestJSONRawAndOrdering(t *testing.T) {
	value := query.Object(
		query.Entry{Key: "z", Value: query.String("demo")},
		query.Entry{Key: "a", Value: numberZero(t)},
	)
	var out bytes.Buffer
	err := encodeJSONResults(&out, []query.Value{value}, jsonOptions{maxBytes: 1000})
	if err != nil || out.String() != "{\n  \"z\": \"demo\",\n  \"a\": 0\n}\n" {
		t.Fatalf("ordered JSON = %q, %v", out.String(), err)
	}
	out.Reset()
	err = encodeJSONResults(&out, []query.Value{value}, jsonOptions{sortKeys: true, compact: true, maxBytes: 1000})
	if err != nil || out.String() != "{\"a\":0,\"z\":\"demo\"}\n" {
		t.Fatalf("sorted JSON = %q, %v", out.String(), err)
	}
	out.Reset()
	if err := encodeJSONResults(&out, []query.Value{query.String("demo")}, jsonOptions{raw: true, maxBytes: 100}); err != nil || out.String() != "demo\n" {
		t.Fatalf("raw output = %q, %v", out.String(), err)
	}
	if err := encodeJSONResults(&out, []query.Value{query.Bool(true)}, jsonOptions{raw: true, maxBytes: 100}); err == nil {
		t.Fatal("raw output accepted non-string")
	}
}

func TestJSONOutputLimitBoundsIntermediateBuffer(t *testing.T) {
	value := query.String(strings.Repeat("x", 1<<20))
	var out bytes.Buffer
	err := encodeJSONResults(&out, []query.Value{value}, jsonOptions{compact: true, maxBytes: 64})
	if err == nil || !strings.Contains(err.Error(), "output byte limit") {
		t.Fatalf("oversized output error = %v", err)
	}
	if out.Len() != 0 {
		t.Fatalf("output was written before limit validation: %d bytes", out.Len())
	}
}

func TestJSONOutputLimitBoundsEscapedStrings(t *testing.T) {
	tests := []struct {
		name  string
		value query.Value
		limit int64
	}{
		{name: "string value", value: query.String("\x00\x00"), limit: 8},
		{name: "object key", value: query.Object(query.Entry{Key: "\x00\x00", Value: query.Null()}), limit: 12},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var out bytes.Buffer
			err := encodeJSONResults(&out, []query.Value{test.value}, jsonOptions{compact: true, maxBytes: test.limit})
			if err == nil || !strings.Contains(err.Error(), "output byte limit") {
				t.Fatalf("escaped output error = %v", err)
			}
			if out.Len() != 0 {
				t.Fatalf("output was written before limit validation: %d bytes", out.Len())
			}
		})
	}
}

func TestTLPSOutputAndIdentityFailure(t *testing.T) {
	value := query.Object(query.Entry{Key: "items", Value: query.Array(query.String("a"), numberZero(t))})
	data, err := encodeTLPS(value, 1000)
	if err != nil || string(data) != "const result = {\"items\": [\"a\", 0]};\n" {
		t.Fatalf("TLPS output = %q, %v", data, err)
	}
	primitiveArray := query.Value{
		Kind: query.ArrayKind,
		Array: []query.Value{
			{Kind: query.StringKind, String: "auth", DeclaredType: "string", ResolvedType: "string"},
			{Kind: query.StringKind, String: "logs", DeclaredType: "string", ResolvedType: "string"},
		},
	}
	data, err = encodeTLPS(primitiveArray, 1000)
	if err != nil || string(data) != "const result = [\"auth\", \"logs\"];\n" {
		t.Fatalf("primitive array TLPS output = %q, %v", data, err)
	}
	inferredObject := query.Value{
		Kind: query.ObjectKind, ResolvedType: "object",
		Object: []query.Entry{{Key: "value", Value: query.String("plain")}},
	}
	data, err = encodeTLPS(inferredObject, 1000)
	if err != nil || !strings.Contains(string(data), `"value": "plain"`) {
		t.Fatalf("inferred object TLPS output = %q, %v", data, err)
	}
	identity := query.Object(query.Entry{Key: "record", Value: query.Value{Kind: query.ObjectKind, StructName: "Record"}})
	if _, err := encodeTLPS(identity, 1000); err == nil || !strings.Contains(err.Error(), "cannot preserve TLPS identity at /record") {
		t.Fatalf("identity output error = %v", err)
	}
	if _, err := encodeTLPS(value, 2); err == nil {
		t.Fatal("output limit was ignored")
	}
}

func numberZero(t *testing.T) query.Value {
	t.Helper()
	value, err := query.Numeric("0")
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestTLPSResultCardinality(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--output", "tlps", "empty"}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "exactly one result") {
		t.Fatalf("empty result = %d, %q, %q", status, stdout, stderr)
	}
	status, stdout, stderr = invoke([]string{"--output", "tlps", "1, 2"}, "")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "got 2") {
		t.Fatalf("multiple results = %d, %q, %q", status, stdout, stderr)
	}
}

func TestOutputWriterFailure(t *testing.T) {
	err := encodeJSONResults(failedWriter{}, []query.Value{query.String("value")}, jsonOptions{maxBytes: 100})
	if !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("writer error = %v", err)
	}
}

func TestCLIIdentityPreservationFailure(t *testing.T) {
	status, stdout, stderr := invoke([]string{"--output", "tlps", "."}, "struct Record { value: int64; }; const record = Record{value = 1};")
	if status != 1 || stdout != "" || !strings.Contains(stderr, "cannot preserve TLPS identity at /record") {
		t.Fatalf("identity result = %d, %q, %q", status, stdout, stderr)
	}
}
