package query

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
)

type Program struct{ root node }
type Limits struct{ Results, Visits, StringBytes, OutputBytes int }

func DefaultLimits() Limits { return Limits{100000, 1000000, 1 << 20, 10 << 20} }

type runtime struct {
	limits                       Limits
	results, visits, stringBytes int
}

func (p Program) Eval(input Value) ([]Value, error) {
	return p.EvalWithLimits(input, DefaultLimits())
}

func (p Program) EvalWithLimits(input Value, limits Limits) ([]Value, error) {
	defaults := DefaultLimits()
	if limits.Results <= 0 {
		limits.Results = defaults.Results
	}
	if limits.Visits <= 0 {
		limits.Visits = defaults.Visits
	}
	if limits.StringBytes <= 0 {
		limits.StringBytes = defaults.StringBytes
	}
	if limits.OutputBytes <= 0 {
		limits.OutputBytes = defaults.OutputBytes
	}
	r := runtime{limits: limits}
	values, err := r.eval(p.root, input)
	if err != nil {
		return nil, err
	}
	if err := r.outputCheck(values, p.root.nodePos()); err != nil {
		return nil, err
	}
	return values, nil
}
func (r *runtime) chargeResult(v Value, pos position) error {
	r.results++
	if r.results > r.limits.Results {
		return &diagnostic{pos, "generated result limit exceeded"}
	}
	if v.Kind == StringKind {
		r.stringBytes += len(v.String)
		if r.stringBytes > r.limits.StringBytes {
			return &diagnostic{pos, "string growth limit exceeded"}
		}
	}
	return nil
}
func (r *runtime) visit(pos position) error {
	r.visits++
	if r.visits > r.limits.Visits {
		return &diagnostic{pos, "collection visit limit exceeded"}
	}
	return nil
}

func (r *runtime) chargeComposite(size int, pos position) error {
	if size < 0 || size > r.limits.Visits-r.visits {
		return &diagnostic{pos, "collection visit limit exceeded"}
	}
	r.visits += size
	return nil
}

func (r *runtime) eval(n node, input Value) ([]Value, error) {
	switch x := n.(type) {
	case literalNode:
		if err := r.chargeResult(x.value, x.pos); err != nil {
			return nil, err
		}
		return []Value{x.value}, nil
	case pathNode:
		values := []Value{input}
		for _, step := range x.steps {
			var next []Value
			for _, v := range values {
				if err := r.visit(x.pos); err != nil {
					return nil, err
				}
				if step.iterate {
					if v.Kind != ArrayKind {
						return nil, &diagnostic{x.pos, "array iteration applied to non-array"}
					}
					if err := r.chargeComposite(len(v.Array), x.pos); err != nil {
						return nil, err
					}
					next = append(next, v.Array...)
					continue
				}
				if step.byIndex {
					if v.Kind != ArrayKind {
						return nil, &diagnostic{x.pos, "array index applied to non-array"}
					}
					if step.index >= 0 && step.index < len(v.Array) {
						next = append(next, v.Array[step.index])
					} else {
						next = append(next, Null())
					}
					continue
				}
				if v.Kind != ObjectKind {
					return nil, &diagnostic{x.pos, "object key applied to non-object"}
				}
				child, ok := v.Lookup(step.key)
				if !ok {
					child = Null()
				}
				next = append(next, child)
			}
			values = next
		}
		for _, v := range values {
			if err := r.chargeResult(v, x.pos); err != nil {
				return nil, err
			}
		}
		return values, nil
	case streamNode:
		var out []Value
		for _, item := range x.items {
			v, e := r.eval(item, input)
			if e != nil {
				return nil, e
			}
			out = append(out, v...)
		}
		return out, nil
	case binaryNode:
		left, err := r.eval(x.left, input)
		if err != nil {
			return nil, err
		}
		if x.op == "|" {
			var out []Value
			for _, v := range left {
				got, e := r.eval(x.right, v)
				if e != nil {
					return nil, e
				}
				out = append(out, got...)
			}
			return out, nil
		}
		right, err := r.eval(x.right, input)
		if err != nil {
			return nil, err
		}
		if len(left) != 1 || len(right) != 1 {
			return nil, &diagnostic{x.pos, "operator operands must each produce one value"}
		}
		var v Value
		if x.op == "+" {
			v, err = r.add(left[0], right[0], x.pos)
		} else {
			c, e := compare(left[0], right[0])
			err = e
			switch x.op {
			case "==":
				v = Bool(c == 0)
			case "!=":
				v = Bool(c != 0)
			case "<":
				v = Bool(c < 0)
			case "<=":
				v = Bool(c <= 0)
			case ">":
				v = Bool(c > 0)
			case ">=":
				v = Bool(c >= 0)
			}
		}
		if err != nil {
			return nil, &diagnostic{x.pos, err.Error()}
		}
		if err = r.chargeResult(v, x.pos); err != nil {
			return nil, err
		}
		return []Value{v}, nil
	case listNode:
		if !x.object {
			var values []Value
			for _, it := range x.items {
				got, e := r.eval(it, input)
				if e != nil {
					return nil, e
				}
				if e := r.chargeComposite(len(got), x.pos); e != nil {
					return nil, e
				}
				values = append(values, got...)
			}
			return []Value{Array(values...)}, nil
		}
		entries := make([]Entry, 0, len(x.members))
		for _, m := range x.members {
			var got []Value
			var e error
			if m.shorthand {
				got, e = r.eval(pathNode{base{x.pos}, []pathStep{{key: m.key}}}, input)
			} else {
				got, e = r.eval(m.expr, input)
			}
			if e != nil {
				return nil, e
			}
			if len(got) != 1 {
				return nil, &diagnostic{x.pos, "object member must produce one value"}
			}
			if e := r.chargeComposite(1, x.pos); e != nil {
				return nil, e
			}
			entries = append(entries, Entry{m.key, got[0]})
		}
		return []Value{Object(entries...)}, nil
	case callNode:
		values, err := r.call(x, input)
		if err != nil {
			return nil, err
		}
		for _, value := range values {
			if err := r.chargeResult(value, x.pos); err != nil {
				return nil, err
			}
		}
		return values, nil
	default:
		return nil, fmt.Errorf("invalid query node")
	}
}
func (r *runtime) add(a, b Value, pos position) (Value, error) {
	if a.Kind != b.Kind {
		return Value{}, fmt.Errorf("cannot add %s and %s", a.typeName(), b.typeName())
	}
	switch a.Kind {
	case NumberKind:
		n, e := a.Number.Add(b.Number)
		return Value{Kind: NumberKind, Number: n}, e
	case StringKind:
		if len(b.String) > r.limits.StringBytes || len(a.String) > r.limits.StringBytes-len(b.String) {
			return Value{}, fmt.Errorf("string growth limit exceeded")
		}
		return String(a.String + b.String), nil
	case ArrayKind:
		if len(a.Array) > int(^uint(0)>>1)-len(b.Array) {
			return Value{}, fmt.Errorf("collection visit limit exceeded")
		}
		if err := r.chargeComposite(len(a.Array)+len(b.Array), pos); err != nil {
			return Value{}, err
		}
		return Array(append(append([]Value{}, a.Array...), b.Array...)...), nil
	case ObjectKind:
		if len(a.Object) > int(^uint(0)>>1)-len(b.Object) {
			return Value{}, fmt.Errorf("collection visit limit exceeded")
		}
		if err := r.chargeComposite(len(a.Object)+len(b.Object), pos); err != nil {
			return Value{}, err
		}
		out := append([]Entry(nil), a.Object...)
		for _, e := range b.Object {
			replaced := false
			for i := range out {
				if out[i].Key == e.Key {
					out[i] = e
					replaced = true
					break
				}
			}
			if !replaced {
				out = append(out, e)
			}
		}
		return Object(out...), nil
	default:
		return Value{}, fmt.Errorf("cannot add %s values", a.typeName())
	}
}
func (r *runtime) call(c callNode, input Value) ([]Value, error) {
	argCount := len(c.args)
	arity := map[string]int{"select": 1, "map": 1, "has": 1, "sort_by": 1}
	if n, ok := arity[c.name]; ok && argCount != n {
		return nil, &diagnostic{c.pos, fmt.Sprintf("%s expects %d argument", c.name, n)}
	}
	if _, ok := arity[c.name]; !ok && argCount != 0 {
		return nil, &diagnostic{c.pos, c.name + " takes no arguments"}
	}
	if c.name == "empty" {
		return nil, nil
	}
	if c.name == "select" {
		conditions, e := r.eval(c.args[0], input)
		if e != nil {
			return nil, e
		}
		out := []Value{}
		for _, v := range conditions {
			if v.truthy() {
				if err := r.chargeComposite(1, c.pos); err != nil {
					return nil, err
				}
				out = append(out, input)
			}
		}
		return out, nil
	}
	if c.name == "map" {
		if input.Kind != ArrayKind {
			return nil, &diagnostic{c.pos, "map expects an array"}
		}
		out := []Value{}
		for _, v := range input.Array {
			if e := r.visit(c.pos); e != nil {
				return nil, e
			}
			got, e := r.eval(c.args[0], v)
			if e != nil {
				return nil, e
			}
			if e := r.chargeComposite(len(got), c.pos); e != nil {
				return nil, e
			}
			out = append(out, got...)
		}
		return []Value{Array(out...)}, nil
	}
	if c.name == "has" {
		key, e := r.eval(c.args[0], input)
		if e != nil {
			return nil, e
		}
		if len(key) != 1 {
			return nil, &diagnostic{c.pos, "has key must produce one value"}
		}
		found := false
		switch input.Kind {
		case ObjectKind:
			if key[0].Kind != StringKind {
				return nil, &diagnostic{c.pos, "object has requires a string key"}
			}
			_, found = input.Lookup(key[0].String)
		case ArrayKind:
			if key[0].Kind != NumberKind {
				return nil, &diagnostic{c.pos, "array has requires an integer index"}
			}
			index, err := key[0].Number.rat()
			if err != nil || !index.IsInt() || !index.Num().IsInt64() {
				return nil, &diagnostic{c.pos, "array has requires an integer index"}
			}
			n := index.Num().Int64()
			found = n >= 0 && uint64(n) < uint64(len(input.Array))
		default:
			return nil, &diagnostic{c.pos, "has expects an object or array"}
		}
		return []Value{Bool(found)}, nil
	}
	switch c.name {
	case "keys":
		if input.Kind == ObjectKind {
			if err := r.chargeComposite(len(input.Object), c.pos); err != nil {
				return nil, err
			}
			keys := make([]string, len(input.Object))
			for i, e := range input.Object {
				keys[i] = e.Key
			}
			sort.Strings(keys)
			out := make([]Value, len(keys))
			for i, k := range keys {
				out[i] = String(k)
			}
			return []Value{Array(out...)}, nil
		}
		if input.Kind == ArrayKind {
			if err := r.chargeComposite(len(input.Array), c.pos); err != nil {
				return nil, err
			}
			out := make([]Value, len(input.Array))
			for i := range out {
				out[i] = Value{Kind: NumberKind, Number: Number{strconv.Itoa(i)}}
			}
			return []Value{Array(out...)}, nil
		}
		return nil, &diagnostic{c.pos, "keys expects an object or array"}
	case "length":
		n := input.length()
		if n < 0 {
			return nil, &diagnostic{c.pos, "length expects a string, array, object, or null"}
		}
		return []Value{{Kind: NumberKind, Number: Number{strconv.Itoa(n)}}}, nil
	case "type":
		return []Value{String(input.typeName())}, nil
	case "tostring":
		if input.Kind == StringKind {
			return []Value{input}, nil
		}
		s, e := input.JSONWithLimit(r.limits.OutputBytes)
		if e != nil {
			return nil, &diagnostic{c.pos, e.Error()}
		}
		return []Value{String(s)}, nil
	case "tonumber":
		if input.Kind == NumberKind {
			return []Value{input}, nil
		}
		if input.Kind != StringKind {
			return nil, &diagnostic{c.pos, "tonumber expects a number or numeric string"}
		}
		n, e := ParseNumber(input.String)
		if e != nil {
			return nil, &diagnostic{c.pos, "invalid numeric string"}
		}
		return []Value{{Kind: NumberKind, Number: n}}, nil
	case "sort", "unique", "sort_by":
		if input.Kind != ArrayKind {
			return nil, &diagnostic{c.pos, c.name + " expects an array"}
		}
		if err := r.chargeComposite(len(input.Array), c.pos); err != nil {
			return nil, err
		}
		type pair struct{ value, key Value }
		items := make([]pair, len(input.Array))
		for i, v := range input.Array {
			items[i].value = v
			items[i].key = v
			if c.name == "sort_by" {
				k, e := r.eval(c.args[0], v)
				if e != nil {
					return nil, e
				}
				if len(k) != 1 {
					return nil, &diagnostic{c.pos, "sort_by key must produce one value"}
				}
				items[i].key = k[0]
			}
		}
		var cmpErr error
		sort.SliceStable(items, func(i, j int) bool {
			v, e := compare(items[i].key, items[j].key)
			if e != nil {
				cmpErr = e
				return false
			}
			return v < 0
		})
		if cmpErr != nil {
			return nil, &diagnostic{c.pos, cmpErr.Error()}
		}
		out := make([]Value, 0, len(items))
		for _, it := range items {
			if c.name == "unique" && len(out) > 0 {
				eq, e := equal(out[len(out)-1], it.value)
				if e != nil {
					return nil, &diagnostic{c.pos, e.Error()}
				}
				if eq {
					continue
				}
			}
			out = append(out, it.value)
		}
		return []Value{Array(out...)}, nil
	case "add":
		if input.Kind != ArrayKind {
			return nil, &diagnostic{c.pos, "add expects an array"}
		}
		if len(input.Array) == 0 {
			return []Value{Null()}, nil
		}
		v := input.Array[0]
		for _, next := range input.Array[1:] {
			var e error
			v, e = r.add(v, next, c.pos)
			if e != nil {
				return nil, &diagnostic{c.pos, e.Error()}
			}
		}
		return []Value{v}, nil
	case "reverse":
		switch input.Kind {
		case ArrayKind:
			if err := r.chargeComposite(len(input.Array), c.pos); err != nil {
				return nil, err
			}
			out := append([]Value(nil), input.Array...)
			for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
				out[i], out[j] = out[j], out[i]
			}
			return []Value{Array(out...)}, nil
		case StringKind:
			runes := []rune(input.String)
			for i, j := 0, len(runes)-1; i < j; i, j = i+1, j-1 {
				runes[i], runes[j] = runes[j], runes[i]
			}
			return []Value{String(string(runes))}, nil
		default:
			return nil, &diagnostic{c.pos, "reverse expects an array or string"}
		}
	default:
		return nil, &diagnostic{c.pos, "unknown builtin " + c.name}
	}
}
func (v Value) typeName() string {
	switch v.Kind {
	case NullKind:
		return "null"
	case BoolKind:
		return "boolean"
	case NumberKind:
		return "number"
	case StringKind:
		return "string"
	case ArrayKind:
		return "array"
	case ObjectKind:
		return "object"
	}
	return "invalid"
}
func equal(a, b Value) (bool, error) { c, e := compare(a, b); return c == 0, e }
func compare(a, b Value) (int, error) {
	if a.Kind != b.Kind {
		if a.Kind < b.Kind {
			return -1, nil
		}
		return 1, nil
	}
	switch a.Kind {
	case NullKind:
		return 0, nil
	case BoolKind:
		if a.Bool == b.Bool {
			return 0, nil
		}
		if !a.Bool {
			return -1, nil
		}
		return 1, nil
	case NumberKind:
		return a.Number.Compare(b.Number)
	case StringKind:
		if a.String < b.String {
			return -1, nil
		}
		if a.String > b.String {
			return 1, nil
		}
		return 0, nil
	case ArrayKind:
		for i := 0; i < len(a.Array) && i < len(b.Array); i++ {
			c, e := compare(a.Array[i], b.Array[i])
			if e != nil || c != 0 {
				return c, e
			}
		}
		if len(a.Array) < len(b.Array) {
			return -1, nil
		}
		if len(a.Array) > len(b.Array) {
			return 1, nil
		}
		return 0, nil
	case ObjectKind:
		x, y := append([]Entry(nil), a.Object...), append([]Entry(nil), b.Object...)
		sort.Slice(x, func(i, j int) bool { return x[i].Key < x[j].Key })
		sort.Slice(y, func(i, j int) bool { return y[i].Key < y[j].Key })
		for i := 0; i < len(x) && i < len(y); i++ {
			if x[i].Key < y[i].Key {
				return -1, nil
			}
			if x[i].Key > y[i].Key {
				return 1, nil
			}
			c, e := compare(x[i].Value, y[i].Value)
			if e != nil || c != 0 {
				return c, e
			}
		}
		if len(x) < len(y) {
			return -1, nil
		}
		if len(x) > len(y) {
			return 1, nil
		}
		return 0, nil
	}
	return 0, fmt.Errorf("invalid value kind")
}

func (r *runtime) outputCheck(values []Value, pos position) error {
	total := 0
	for _, v := range values {
		size, err := boundedJSONSize(v, r.limits.OutputBytes-total)
		if err != nil {
			return err
		}
		if size < 0 || total+size > r.limits.OutputBytes {
			return &diagnostic{pos, "output byte limit exceeded"}
		}
		total += size
	}
	return nil
}

func boundedJSONSize(v Value, remaining int) (int, error) {
	if remaining < 0 {
		return -1, nil
	}
	switch v.Kind {
	case ArrayKind:
		size := 2
		for i, child := range v.Array {
			if i > 0 {
				size++
			}
			childSize, err := boundedJSONSize(child, remaining-size)
			if err != nil || childSize < 0 {
				return -1, err
			}
			size += childSize
			if size > remaining {
				return -1, nil
			}
		}
		return size, nil
	case ObjectKind:
		size := 2
		for i, entry := range v.Object {
			if i > 0 {
				size++
			}
			if len(entry.Key) > remaining-size {
				return -1, nil
			}
			key, err := json.Marshal(entry.Key)
			if err != nil {
				return 0, err
			}
			size += len(key) + 1
			childSize, err := boundedJSONSize(entry.Value, remaining-size)
			if err != nil || childSize < 0 {
				return -1, err
			}
			size += childSize
			if size > remaining {
				return -1, nil
			}
		}
		return size, nil
	case StringKind:
		if len(v.String) > remaining {
			return -1, nil
		}
	}
	encoded, err := v.JSON()
	if err != nil {
		return 0, err
	}
	if len(encoded) > remaining {
		return -1, nil
	}
	return len(encoded), nil
}
