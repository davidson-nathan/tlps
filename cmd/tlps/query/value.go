package query

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"
)

type Kind uint8

const (
	NullKind Kind = iota
	BoolKind
	NumberKind
	StringKind
	ArrayKind
	ObjectKind
)

type Entry struct {
	Key   string
	Value Value
}

type Value struct {
	Kind               Kind
	Bool               bool
	String             string
	Number             Number
	Array              []Value
	Object             []Entry
	DeclaredType       string
	ResolvedType       string
	DynamicType        string
	StructName         string
	EnumName           string
	EnumMember         string
	UnionBranch        string
	UnionPath          []string
	UnionDiscriminator string
	Reference          string
	Forced             bool
	Extra              bool
	Absent             bool
	AbsentFields       []string
	SourceLine         int
	SourceColumn       int
	SemanticPath       string
}

func Null() Value           { return Value{Kind: NullKind} }
func Bool(v bool) Value     { return Value{Kind: BoolKind, Bool: v} }
func String(v string) Value { return Value{Kind: StringKind, String: v} }
func Numeric(v string) (Value, error) {
	n, err := ParseNumber(v)
	return Value{Kind: NumberKind, Number: n}, err
}
func Array(v ...Value) Value  { return Value{Kind: ArrayKind, Array: append([]Value(nil), v...)} }
func Object(v ...Entry) Value { return Value{Kind: ObjectKind, Object: append([]Entry(nil), v...)} }

func (v Value) Lookup(key string) (Value, bool) {
	for _, entry := range v.Object {
		if entry.Key == key {
			return entry.Value, true
		}
	}
	return Null(), false
}

func (v Value) JSON() (string, error) {
	return v.JSONWithLimit(int(^uint(0) >> 1))
}

func (v Value) JSONWithLimit(maxBytes int) (string, error) {
	if maxBytes < 0 {
		return "", fmt.Errorf("output byte limit exceeded")
	}
	var out strings.Builder
	if err := v.appendJSON(&out, maxBytes); err != nil {
		return "", err
	}
	return out.String(), nil
}

func (v Value) appendJSON(out *strings.Builder, maxBytes int) error {
	write := func(value string) error {
		if len(value) > maxBytes-out.Len() {
			return fmt.Errorf("output byte limit exceeded")
		}
		out.WriteString(value)
		return nil
	}
	switch v.Kind {
	case NullKind:
		return write("null")
	case BoolKind:
		if v.Bool {
			return write("true")
		}
		return write("false")
	case NumberKind:
		number, err := v.Number.Canonical()
		if err != nil {
			return err
		}
		return write(number)
	case StringKind:
		data, err := json.Marshal(v.String)
		if err != nil {
			return err
		}
		return write(string(data))
	case ArrayKind:
		if err := write("["); err != nil {
			return err
		}
		for i := range v.Array {
			if i > 0 {
				if err := write(","); err != nil {
					return err
				}
			}
			if err := v.Array[i].appendJSON(out, maxBytes); err != nil {
				return err
			}
		}
		return write("]")
	case ObjectKind:
		entries := append([]Entry(nil), v.Object...)
		sort.SliceStable(entries, func(i, j int) bool { return entries[i].Key < entries[j].Key })
		if err := write("{"); err != nil {
			return err
		}
		for i, entry := range entries {
			if i > 0 {
				if err := write(","); err != nil {
					return err
				}
			}
			k, _ := json.Marshal(entry.Key)
			if err := write(string(k)); err != nil {
				return err
			}
			if err := write(":"); err != nil {
				return err
			}
			if err := entry.Value.appendJSON(out, maxBytes); err != nil {
				return err
			}
		}
		return write("}")
	default:
		return fmt.Errorf("invalid value kind")
	}
}

func (v Value) truthy() bool { return !(v.Kind == NullKind || v.Kind == BoolKind && !v.Bool) }
func (v Value) length() int {
	switch v.Kind {
	case StringKind:
		return utf8.RuneCountInString(v.String)
	case ArrayKind:
		return len(v.Array)
	case ObjectKind:
		return len(v.Object)
	case NullKind:
		return 0
	}
	return -1
}
