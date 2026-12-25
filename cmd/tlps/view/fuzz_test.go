package view

import (
	"testing"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
	tlps "github.com/davidson-nathan/tlps/go"
)

func FuzzConvert(f *testing.F) {
	f.Add("const value = { count: 1, label: \"sample\" };")
	f.Add("struct Item { optional: string?; }; const item = Item{};")
	f.Fuzz(func(t *testing.T, source string) {
		if len(source) > 1<<16 {
			t.Skip()
		}
		doc, err := tlps.ParseWithLimits([]byte(source), tlps.DefaultLimits())
		if err != nil {
			return
		}
		root := doc.Root()
		converted, err := Convert(root)
		if err != nil {
			t.Fatal(err)
		}
		if converted.Kind != query.ObjectKind {
			t.Fatalf("root kind = %v", converted.Kind)
		}
	})
}

func FuzzParsePublicLibraryBytes(f *testing.F) {
	f.Add([]byte("const value = [1, 2, 3];"))
	f.Add([]byte{0xff, 0, '"'})
	f.Fuzz(func(t *testing.T, source []byte) {
		if len(source) > 1<<16 {
			t.Skip()
		}
		limits := tlps.DefaultLimits()
		limits.MaxInputBytes = 1 << 16
		doc, err := tlps.ParseWithLimits(source, limits)
		if err != nil {
			return
		}
		if _, err := Convert(doc.Root()); err != nil {
			t.Fatal(err)
		}
	})
}
