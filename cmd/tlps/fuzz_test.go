package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
	"github.com/davidson-nathan/tlps/cmd/tlps/view"
	tlps "github.com/davidson-nathan/tlps/go"
)

func FuzzCLIArguments(f *testing.F) {
	f.Add("--null-input\x00.")
	f.Add("--name\x00item\x00--default\x00.")
	f.Add("--limit\x00input-bytes=2\x00.")
	f.Add("--output=unknown")
	f.Fuzz(func(t *testing.T, input string) {
		if len(input) > 512 {
			t.Skip()
		}
		_, _ = parseArgs(strings.Split(input, "\x00"))
	})
}

func FuzzParseTLPSCanonicalRoundTrip(f *testing.F) {
	f.Add("const value = { count: 1, label: \"sample\" };")
	f.Add("struct Item { value: int64 = 1; }; const item = Item{};")
	f.Fuzz(func(t *testing.T, source string) {
		if len(source) > 1<<16 {
			t.Skip()
		}
		limits := tlps.DefaultLimits()
		limits.MaxInputBytes = 1 << 16
		doc, err := tlps.ParseWithLimits([]byte(source), limits)
		if err != nil {
			return
		}
		canonical, err := doc.MarshalWithLimits(limits)
		if err != nil {
			t.Fatal(err)
		}
		reparsed, err := tlps.ParseWithLimits(canonical, limits)
		if err != nil {
			t.Fatal(err)
		}
		again, err := reparsed.MarshalWithLimits(limits)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(canonical, again) {
			t.Fatalf("canonical output is not idempotent")
		}
	})
}

func viewOpenForFuzz(source string, limits tlps.Limits) (query.Value, error) {
	result, err := view.Open(view.Options{
		Stdin:  bytes.NewBufferString(source),
		Limits: limits,
	})
	return result.Value, err
}
