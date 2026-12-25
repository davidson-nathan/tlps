package query

import (
	"reflect"
	"strings"
	"testing"
)

func evaluate(t *testing.T, source string, input Value) []Value {
	t.Helper()
	program, err := Parse(source)
	if err != nil {
		t.Fatal(err)
	}
	values, err := program.Eval(input)
	if err != nil {
		t.Fatal(err)
	}
	return values
}

func TestLexParse(t *testing.T) {
	for _, source := range []string{".a[0] | .", "[1,2]", "{name, \"odd key\": .x}", "select((.a, .b))"} {
		if _, err := Parse(source); err != nil {
			t.Errorf("Parse(%q): %v", source, err)
		}
	}
	for _, source := range []string{".a?", "if true then . else null end", ".a trailing", "\"unterminated", "1e"} {
		if _, err := Parse(source); err == nil {
			t.Errorf("Parse(%q) unexpectedly succeeded", source)
		}
	}
}

func TestPathsStreamsAndConstructors(t *testing.T) {
	root := Object(Entry{"features", Array(String("auth"), String("logs"))}, Entry{"server", Object(Entry{"port", Value{Kind: NumberKind, Number: mustNumber(t, "8080")}})})
	if got := evaluate(t, ".features[]", root); !reflect.DeepEqual(got, []Value{String("auth"), String("logs")}) {
		t.Fatalf("got %#v", got)
	}
	if got := evaluate(t, ".server.port", root); got[0].Number.String() != "8080" {
		t.Fatalf("got %#v", got)
	}
	if got := evaluate(t, "{name, \"display name\": .server.port}", Object(Entry{"name", String("edge")}, Entry{"server", root.Object[1].Value})); len(got) != 1 || len(got[0].Object) != 2 {
		t.Fatalf("got %#v", got)
	}
	if got := evaluate(t, ".missing", root); got[0].Kind != NullKind {
		t.Fatalf("got %#v", got)
	}
}

func TestBuiltinsAndOperators(t *testing.T) {
	in := Array(Value{Kind: NumberKind, Number: mustNumber(t, "3")}, Value{Kind: NumberKind, Number: mustNumber(t, "1")}, Value{Kind: NumberKind, Number: mustNumber(t, "3")})
	if got := evaluate(t, "unique", in); len(got[0].Array) != 2 {
		t.Fatalf("unique: %#v", got)
	}
	if got := evaluate(t, "add", in); got[0].Number.String() != "7" {
		t.Fatalf("add: %#v", got)
	}
	if got := evaluate(t, "map(. + 1)", in); len(got[0].Array) != 3 || got[0].Array[0].Number.String() != "4" {
		t.Fatalf("map: %#v", got)
	}
	if got := evaluate(t, "select(. > 1)", in.Array[0]); len(got) != 1 {
		t.Fatalf("select: %#v", got)
	}
}

func TestNumberExactness(t *testing.T) {
	a := mustNumber(t, "0.1")
	b := mustNumber(t, "1e-1")
	if c, err := a.Compare(b); err != nil || c != 0 {
		t.Fatalf("comparison %d, %v", c, err)
	}
	result, err := a.Add(mustNumber(t, "0.2"))
	if err != nil || result.String() != "0.3" {
		t.Fatalf("addition %q, %v", result.String(), err)
	}
}

func TestCompositeGrowthAndOutputLimits(t *testing.T) {
	program, err := Parse(". + .")
	if err != nil {
		t.Fatal(err)
	}
	_, err = program.EvalWithLimits(Array(String("a"), String("b")), Limits{
		Results: 100, Visits: 3, StringBytes: 100, OutputBytes: 100,
	})
	if err == nil || !strings.Contains(err.Error(), "collection visit limit") {
		t.Fatalf("composite growth error = %v", err)
	}

	program, err = Parse("tostring")
	if err != nil {
		t.Fatal(err)
	}
	_, err = program.EvalWithLimits(Array(String("a"), String("b")), Limits{
		Results: 100, Visits: 100, StringBytes: 100, OutputBytes: 4,
	})
	if err == nil || !strings.Contains(err.Error(), "output byte limit") {
		t.Fatalf("tostring output limit error = %v", err)
	}
}

func TestArrayHasAcceptsIntegralNumberForms(t *testing.T) {
	input := Array(String("first"), String("second"))
	for _, source := range []string{"has(1_0)", "has(1.0)", "has(1e0)"} {
		program, err := Parse(source)
		if err != nil {
			t.Fatalf("Parse(%q): %v", source, err)
		}
		value := input
		if source == "has(1_0)" {
			value = Array(String("zero"), String("one"), String("two"), String("three"), String("four"), String("five"), String("six"), String("seven"), String("eight"), String("nine"), String("ten"))
		}
		got, err := program.Eval(value)
		if err != nil || len(got) != 1 || !got[0].Bool {
			t.Fatalf("Eval(%q) = %#v, %v", source, got, err)
		}
	}
}

func TestDiagnosticsHaveSourcePositions(t *testing.T) {
	_, err := Parse(".a\n | ?")
	if err == nil {
		t.Fatal("expected syntax error")
	}
	d, ok := err.(*diagnostic)
	if !ok || d.Pos.line != 2 || d.Pos.column != 4 {
		t.Fatalf("unexpected diagnostic: %#v", err)
	}

	_, err = Parse(".a trailing")
	d, ok = err.(*diagnostic)
	if !ok || d.Pos.line != 1 || d.Pos.column != 4 {
		t.Fatalf("unexpected trailing-token diagnostic: %#v", err)
	}
}

func TestConstructorNestingLimit(t *testing.T) {
	tests := []struct {
		name        string
		open, close string
	}{
		{name: "arrays", open: "[", close: "]"},
		{name: "objects", open: `{"value":`, close: "}"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source := strings.Repeat(tt.open, maxNesting) + "0" + strings.Repeat(tt.close, maxNesting)
			if _, err := Parse(source); err != nil {
				t.Fatalf("Parse at nesting depth %d: %v", maxNesting, err)
			}
			source = strings.Repeat(tt.open, maxNesting+1) + "0" + strings.Repeat(tt.close, maxNesting+1)
			if _, err := Parse(source); err == nil {
				t.Fatalf("Parse at nesting depth %d unexpectedly succeeded", maxNesting+1)
			}
		})
	}
}

func TestOperatorChainNestingLimit(t *testing.T) {
	for _, operator := range []string{"+", "|"} {
		accepted := strings.TrimSuffix(strings.Repeat("0"+operator, maxNesting), operator) + operator + "0"
		if _, err := Parse(accepted); err != nil {
			t.Fatalf("Parse within %q operator chain limit: %v", operator, err)
		}
		rejected := strings.TrimSuffix(strings.Repeat("0"+operator, maxNesting+1), operator) + operator + "0"
		if _, err := Parse(rejected); err == nil {
			t.Fatalf("Parse beyond %q operator chain limit unexpectedly succeeded", operator)
		}
	}
}

func TestPathStepLimit(t *testing.T) {
	accepted := "." + strings.Repeat("a.", maxPathSteps-1) + "a"
	if _, err := Parse(accepted); err != nil {
		t.Fatalf("Parse within path step limit: %v", err)
	}
	rejected := "." + strings.Repeat("a.", maxPathSteps) + "a"
	if _, err := Parse(rejected); err == nil {
		t.Fatal("Parse beyond path step limit unexpectedly succeeded")
	}
}

func TestNumberCanonical(t *testing.T) {
	canonical, err := mustNumber(t, "1.500").Canonical()
	if err != nil {
		t.Fatal(err)
	}
	if canonical != "1.5" {
		t.Fatalf("Canonical() = %q, want %q", canonical, "1.5")
	}
}

func mustNumber(t *testing.T, text string) Number {
	t.Helper()
	n, err := ParseNumber(text)
	if err != nil {
		t.Fatal(err)
	}
	return n
}
