package view

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
	tlps "github.com/davidson-nathan/tlps/go"
)

func TestLoadStdinAndFile(t *testing.T) {
	source := "const first = 1;\n"
	doc, err := Load(Options{Stdin: strings.NewReader(source)})
	if err != nil || !doc.Has("first") {
		t.Fatalf("Load(stdin) = %v, %v", doc, err)
	}
	path := filepath.Join(t.TempDir(), "input.tlps")
	if err := os.WriteFile(path, []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
	doc, err = Load(Options{Path: path})
	if err != nil || !doc.Has("first") {
		t.Fatalf("Load(file) = %v, %v", doc, err)
	}
}

func TestLoadInputLimit(t *testing.T) {
	limits := tlps.DefaultLimits()
	limits.MaxInputBytes = 4
	if _, err := Load(Options{Stdin: strings.NewReader("const value = 1;"), Limits: limits}); err == nil {
		t.Fatal("Load accepted input beyond its byte limit")
	}
}

func TestViewSelections(t *testing.T) {
	source := "type Count = int64;\nconst first = 1;\nconst second = 2;\ndefault second;\n"
	cases := []struct {
		name      string
		selection Selection
		valueName string
	}{
		{name: "root", selection: RootSelection},
		{name: "name", selection: NameSelection, valueName: "first"},
		{name: "default", selection: DefaultSelection, valueName: "second"},
		{name: "schema", selection: SchemaSelection},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			result, err := Open(Options{Stdin: strings.NewReader(source), Selection: test.selection, Name: test.valueName})
			if err != nil {
				t.Fatal(err)
			}
			switch test.selection {
			case RootSelection:
				if len(result.Value.Object) != 2 {
					t.Fatalf("root has %d entries", len(result.Value.Object))
				}
			case NameSelection, DefaultSelection:
				if result.Value.Kind != query.NumberKind {
					t.Fatalf("selected kind = %v", result.Value.Kind)
				}
			case SchemaSelection:
				if len(result.Value.Object) != 1 || result.Value.Object[0].Key != "Count" {
					t.Fatalf("schema declaration order = %#v", result.Value.Object)
				}
			}
		})
	}
	if _, err := Open(Options{Stdin: strings.NewReader(source), Selection: NameSelection, Name: "missing"}); err == nil {
		t.Fatal("missing name succeeded")
	}
	if _, err := Open(Options{Stdin: strings.NewReader("const value = 1;"), Selection: DefaultSelection}); err == nil {
		t.Fatal("missing default succeeded")
	}
}

func TestConvertRetainsValueMetadataAndOwnership(t *testing.T) {
	doc, err := tlps.Parse([]byte(`struct Record { maybe: optional<string>; count: int64 = 7; }; const original = Record!{count = 9007199254740993, extra = true}; const copy = original;`))
	if err != nil {
		t.Fatal(err)
	}
	first, err := Convert(doc.Value("copy"))
	if err != nil {
		t.Fatal(err)
	}
	if first.StructName != "Record" || first.Reference != "original" || !first.Forced {
		t.Fatalf("identity metadata lost: %#v", first)
	}
	if first.Object[0].Key != "count" || first.Object[0].Value.Number.String() != "9007199254740993" {
		t.Fatalf("exact value lost: %#v", first.Object)
	}
	if len(first.Object) != 2 || !first.Object[1].Value.Extra {
		t.Fatalf("extra-field metadata lost: %#v", first.Object)
	}
	if len(first.AbsentFields) != 1 || first.AbsentFields[0] != "maybe" {
		t.Fatalf("optional absence lost: %#v", first.AbsentFields)
	}
	zero, err := query.ParseNumber("0")
	if err != nil {
		t.Fatal(err)
	}
	first.Object[0].Value.Number = zero
	second, err := Convert(doc.Value("copy"))
	if err != nil {
		t.Fatal(err)
	}
	if second.Object[0].Value.Number.String() != "9007199254740993" {
		t.Fatal("mutation escaped into the parsed document")
	}
}

func TestConvertPreservesNestedDefaultsAliasesEnumsAndUnionBranches(t *testing.T) {
	doc, err := tlps.Parse([]byte(`
		type Label = string;
		enum Mode: string { dev = "dev"; prod = "prod"; }
		struct Inner { items = [1, 2]; }
		struct Outer { inner = Inner{}; label: Label; mode: Mode; }
		struct Left { value: string; }
		struct Right { value: int32; }
		type Choice = Left | Right;
		const selected: Choice = Left{value = "ok"};
		const outer = Outer{label = "ready", mode = "dev"};
	`))
	if err != nil {
		t.Fatal(err)
	}

	selected, err := Convert(doc.Value("selected"))
	if err != nil {
		t.Fatal(err)
	}
	if selected.DeclaredType != "Choice" || selected.ResolvedType != "Choice" ||
		selected.UnionBranch != "struct:Left" || len(selected.UnionPath) != 1 ||
		selected.UnionPath[0] != "Left" || selected.StructName != "Left" {
		t.Fatalf("union metadata lost: %#v", selected)
	}

	outer, err := Convert(doc.Value("outer"))
	if err != nil {
		t.Fatal(err)
	}
	label, ok := outer.Lookup("label")
	if !ok || label.DeclaredType != "Label" || label.ResolvedType != "Label" || label.DynamicType != "string" {
		t.Fatalf("alias metadata lost: %#v", label)
	}
	mode, ok := outer.Lookup("mode")
	if !ok || mode.EnumName != "Mode" || mode.EnumMember != "dev" {
		t.Fatalf("enum metadata lost: %#v", mode)
	}

	schema, err := Schema(doc.Schema())
	if err != nil {
		t.Fatal(err)
	}
	outerSchema, ok := schema.Lookup("Outer")
	if !ok {
		t.Fatal("Outer schema declaration missing")
	}
	fields, ok := outerSchema.Lookup("fields")
	if !ok || len(fields.Array) == 0 {
		t.Fatalf("Outer fields missing: %#v", fields)
	}
	innerField, ok := fields.Array[0].Lookup("default")
	if !ok || innerField.StructName != "Inner" {
		t.Fatalf("nested struct default metadata lost: %#v", innerField)
	}
	items, ok := innerField.Lookup("items")
	if !ok || items.Kind != query.ArrayKind || len(items.Array) != 2 ||
		items.Array[0].Number.String() != "1" || items.Array[1].Number.String() != "2" {
		t.Fatalf("nested default value lost: %#v", items)
	}
}

func TestConvertOwnsNestedCollectionsForSharedReferences(t *testing.T) {
	doc, err := tlps.Parse([]byte(`const base = { nested: { items: [1, 2] } }; const first = base; const second = base;`))
	if err != nil {
		t.Fatal(err)
	}
	first, err := Convert(doc.Value("first"))
	if err != nil {
		t.Fatal(err)
	}
	second, err := Convert(doc.Value("second"))
	if err != nil {
		t.Fatal(err)
	}
	if first.Reference != "base" || second.Reference != "base" {
		t.Fatalf("reference metadata lost: first=%#v second=%#v", first, second)
	}

	firstNested, ok := first.Lookup("nested")
	if !ok || len(firstNested.Object) != 1 {
		t.Fatalf("first nested object missing: %#v", firstNested)
	}
	firstItems, ok := firstNested.Lookup("items")
	if !ok || len(firstItems.Array) != 2 {
		t.Fatalf("first nested array missing: %#v", firstItems)
	}
	firstItems.Array[0].Number, err = query.ParseNumber("99")
	if err != nil {
		t.Fatal(err)
	}
	firstNested.Object[0].Value = firstItems
	first.Object[0].Value = firstNested

	secondNested, _ := second.Lookup("nested")
	secondItems, _ := secondNested.Lookup("items")
	if secondItems.Array[0].Number.String() != "1" || secondItems.Array[1].Number.String() != "2" {
		t.Fatalf("nested collections share mutable storage: %#v", secondItems)
	}
}

func TestCanonicalDocument(t *testing.T) {
	result, err := Open(Options{
		Stdin:     strings.NewReader("const value = 1;\ndefault value;\n"),
		Selection: DocumentSelection,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !result.IsDocument || !bytes.Contains(result.Canonical, []byte("default value;")) {
		t.Fatalf("canonical document not returned: %#v", result)
	}
}

func TestNullInput(t *testing.T) {
	result, err := Open(Options{NullInput: true})
	if err != nil || result.Value.Kind != query.NullKind {
		t.Fatalf("null input = %#v, %v", result, err)
	}
	if _, err := Open(Options{NullInput: true, Selection: SchemaSelection}); err == nil {
		t.Fatal("null input accepted with schema selection")
	}
}
