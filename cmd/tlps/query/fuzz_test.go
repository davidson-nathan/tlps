package query

import (
	"strings"
	"testing"
)

func FuzzParseQuery(f *testing.F) {
	for _, source := range []string{".", ".a[] | length", "[1, 2, 3]", "{x: .a}", "select(. != null)", "\"text\"", "1e-2"} {
		f.Add(source)
	}
	f.Fuzz(func(t *testing.T, source string) {
		if len(source) > 1<<16 {
			t.Skip()
		}
		program, err := Parse(source)
		if err != nil {
			return
		}
		_, _ = program.Eval(Null())
	})
}

func FuzzEvalBoundedProgram(f *testing.F) {
	for _, source := range [][]byte{{0}, {0, 1, 2}, {3, 4, 5, 6}} {
		f.Add(source, "node")
	}
	f.Fuzz(func(t *testing.T, choices []byte, key string) {
		if len(choices) > 32 || len(key) > 128 {
			t.Skip()
		}
		fragments := []string{".count", ".enabled", ".items[]", "length", "null", "true"}
		expressions := make([]string, len(choices))
		for i, choice := range choices {
			expressions[i] = fragments[int(choice)%len(fragments)]
		}
		source := "[" + strings.Join(expressions, ",") + "]"
		program, err := Parse(source)
		if err != nil {
			return
		}
		input := Object(
			Entry{Key: key, Value: String("bounded")},
			Entry{Key: "items", Value: Array(fuzzNumber("1"), fuzzNumber("2"))},
			Entry{Key: "enabled", Value: Bool(true)},
			Entry{Key: "count", Value: fuzzNumber("3")},
		)
		_, _ = program.Eval(input)
	})
}

func fuzzNumber(source string) Value {
	value, err := Numeric(source)
	if err != nil {
		panic(err)
	}
	return value
}
