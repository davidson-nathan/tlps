package query

import (
	"fmt"
	"strconv"
)

type node interface{ nodePos() position }
type base struct{ pos position }

func (b base) nodePos() position { return b.pos }

type literalNode struct {
	base
	value Value
}
type pathNode struct {
	base
	steps []pathStep
}
type pathStep struct {
	key     string
	index   int
	iterate bool
	byIndex bool
}
type binaryNode struct {
	base
	op          string
	left, right node
}
type streamNode struct {
	base
	items []node
}
type listNode struct {
	base
	items   []node
	object  bool
	members []member
}
type member struct {
	key       string
	expr      node
	shorthand bool
}
type callNode struct {
	base
	name string
	args []node
}

type parser struct {
	tokens       []token
	at           int
	nodes, depth int
	pathSteps    int
}

const maxNesting = 128
const maxPathSteps = 1024

func Parse(source string) (Program, error) {
	ts, err := lex(source)
	if err != nil {
		return Program{}, err
	}
	p := parser{tokens: ts}
	root, err := p.comma()
	if err != nil {
		return Program{}, err
	}
	if p.peek().kind != "eof" {
		return Program{}, p.fail(p.peek(), "trailing token "+strconv.Quote(p.peek().text))
	}
	return Program{root: root}, nil
}
func (p *parser) peek() token { return p.tokens[p.at] }
func (p *parser) take() token {
	t := p.peek()
	if p.at < len(p.tokens)-1 {
		p.at++
	}
	return t
}
func (p *parser) accept(k string) bool {
	if p.peek().kind == k {
		p.take()
		return true
	}
	return false
}
func (p *parser) fail(t token, msg string) error { return &diagnostic{t.pos, msg} }
func (p *parser) make(n node) (node, error) {
	p.nodes++
	if p.nodes > 100000 {
		return nil, p.fail(p.peek(), "AST node limit exceeded")
	}
	return n, nil
}
func (p *parser) enterDepth(t token) error {
	p.depth++
	if p.depth > maxNesting {
		p.depth--
		return p.fail(t, "query nesting limit exceeded")
	}
	return nil
}
func (p *parser) comma() (node, error) {
	first, err := p.pipe()
	if err != nil {
		return nil, err
	}
	items := []node{first}
	for p.accept(",") {
		n, e := p.pipe()
		if e != nil {
			return nil, e
		}
		items = append(items, n)
	}
	if len(items) == 1 {
		return first, nil
	}
	return p.make(streamNode{base{first.nodePos()}, items})
}
func (p *parser) pipe() (node, error) {
	n, e := p.compare()
	if e != nil {
		return nil, e
	}
	chainDepth := 0
	for p.accept("|") {
		chainDepth++
		if p.depth+chainDepth > maxNesting {
			return nil, p.fail(p.peek(), "query nesting limit exceeded")
		}
		p.depth += chainDepth - 1
		r, err := p.compare()
		p.depth -= chainDepth - 1
		if err != nil {
			return nil, err
		}
		n, e = p.make(binaryNode{base{n.nodePos()}, "|", n, r})
		if e != nil {
			return nil, e
		}
	}
	return n, nil
}
func (p *parser) compare() (node, error) {
	n, e := p.add()
	if e != nil {
		return nil, e
	}
	if p.peek().kind == "op" {
		op := p.peek()
		if op.text != "==" && op.text != "!=" && op.text != "<" && op.text != "<=" && op.text != ">" && op.text != ">=" {
			return nil, p.fail(op, "unsupported operator "+strconv.Quote(op.text))
		}
		p.take()
		r, err := p.add()
		if err != nil {
			return nil, err
		}
		n, e = p.make(binaryNode{base{op.pos}, op.text, n, r})
	}
	return n, e
}
func (p *parser) add() (node, error) {
	n, e := p.primary()
	if e != nil {
		return nil, e
	}
	chainDepth := 0
	for p.accept("+") {
		chainDepth++
		if p.depth+chainDepth > maxNesting {
			return nil, p.fail(p.peek(), "query nesting limit exceeded")
		}
		p.depth += chainDepth - 1
		r, err := p.primary()
		p.depth -= chainDepth - 1
		if err != nil {
			return nil, err
		}
		n, e = p.make(binaryNode{base{n.nodePos()}, "+", n, r})
		if e != nil {
			return nil, e
		}
	}
	return n, nil
}
func (p *parser) primary() (node, error) {
	t := p.peek()
	if p.accept("(") {
		if err := p.enterDepth(t); err != nil {
			return nil, err
		}
		defer func() { p.depth-- }()
		n, e := p.comma()
		if e != nil {
			return nil, e
		}
		if !p.accept(")") {
			return nil, p.fail(p.peek(), "expected )")
		}
		return n, nil
	}
	if t.kind == "." {
		p.take()
		path := pathNode{base{t.pos}, nil}
		allowIdentifier := true
		for {
			if p.accept(".") {
				allowIdentifier = true
				if p.peek().kind != "ident" {
					return nil, p.fail(p.peek(), "expected path identifier")
				}
				continue
			}
			if allowIdentifier && p.peek().kind == "ident" {
				step := p.take()
				if err := p.addPathStep(step); err != nil {
					return nil, err
				}
				path.steps = append(path.steps, pathStep{key: step.text})
				allowIdentifier = false
				continue
			}
			if p.accept("[") {
				if p.accept("]") {
					if err := p.addPathStep(p.tokens[p.at-1]); err != nil {
						return nil, err
					}
					path.steps = append(path.steps, pathStep{iterate: true})
					continue
				}
				x := p.take()
				if err := p.addPathStep(x); err != nil {
					return nil, err
				}
				if x.kind == "string" {
					path.steps = append(path.steps, pathStep{key: x.text})
				} else if x.kind == "number" {
					i, err := strconv.Atoi(x.text)
					if err != nil || i < 0 {
						return nil, p.fail(x, "array index must be a non-negative integer")
					}
					path.steps = append(path.steps, pathStep{index: i, byIndex: true})
				} else {
					return nil, p.fail(x, "expected string or integer path key")
				}
				if !p.accept("]") {
					return nil, p.fail(p.peek(), "expected ]")
				}
				continue
			}
			break
		}
		return p.make(path)
	}
	if t.kind == "number" {
		p.take()
		n, _ := ParseNumber(t.text)
		return p.make(literalNode{base{t.pos}, Value{Kind: NumberKind, Number: n}})
	}
	if t.kind == "string" {
		p.take()
		return p.make(literalNode{base{t.pos}, String(t.text)})
	}
	if t.kind == "ident" {
		p.take()
		switch t.text {
		case "null":
			return p.make(literalNode{base{t.pos}, Null()})
		case "true":
			return p.make(literalNode{base{t.pos}, Bool(true)})
		case "false":
			return p.make(literalNode{base{t.pos}, Bool(false)})
		}
		if p.accept("(") {
			if err := p.enterDepth(t); err != nil {
				return nil, err
			}
			defer func() { p.depth-- }()
			if isZeroBuiltin(t.text) {
				return nil, p.fail(t, "zero-arity builtin must be written without parentheses")
			}
			if !isCallable(t.text) {
				return nil, p.fail(t, fmt.Sprintf("unknown function %q", t.text))
			}
			var args []node
			if !p.accept(")") {
				for {
					a, e := p.pipe()
					if e != nil {
						return nil, e
					}
					args = append(args, a)
					if p.accept(")") {
						break
					}
					if !p.accept(",") {
						return nil, p.fail(p.peek(), "expected , or )")
					}
				}
			}
			return p.make(callNode{base{t.pos}, t.text, args})
		}
		if isZeroBuiltin(t.text) {
			return p.make(callNode{base{t.pos}, t.text, nil})
		}
		return nil, p.fail(t, fmt.Sprintf("unknown identifier %q", t.text))
	}
	if p.accept("[") {
		if err := p.enterDepth(t); err != nil {
			return nil, err
		}
		defer func() { p.depth-- }()
		var items []node
		if !p.accept("]") {
			for {
				x, e := p.pipe()
				if e != nil {
					return nil, e
				}
				items = append(items, x)
				if p.accept("]") {
					break
				}
				if !p.accept(",") {
					return nil, p.fail(p.peek(), "expected , or ]")
				}
			}
		}
		return p.make(listNode{base{t.pos}, items, false, nil})
	}
	if p.accept("{") {
		if err := p.enterDepth(t); err != nil {
			return nil, err
		}
		defer func() { p.depth-- }()
		var members []member
		if !p.accept("}") {
			for {
				key := p.take()
				m := member{key: key.text}
				if key.kind == "ident" {
					if p.accept(":") {
						var err error
						m.expr, err = p.pipe()
						if err != nil {
							return nil, err
						}
					} else {
						m.shorthand = true
					}
				} else if key.kind == "string" {
					if !p.accept(":") {
						return nil, p.fail(p.peek(), "expected :")
					}
					var e error
					m.expr, e = p.pipe()
					if e != nil {
						return nil, e
					}
				} else {
					return nil, p.fail(key, "expected object key")
				}
				members = append(members, m)
				if p.accept("}") {
					break
				}
				if !p.accept(",") {
					return nil, p.fail(p.peek(), "expected , or }")
				}
			}
		}
		return p.make(listNode{base{t.pos}, nil, true, members})
	}
	return nil, p.fail(t, "expected query expression")
}

func (p *parser) addPathStep(t token) error {
	p.pathSteps++
	if p.pathSteps > maxPathSteps {
		return p.fail(t, "path step limit exceeded")
	}
	return nil
}

func isZeroBuiltin(name string) bool {
	switch name {
	case "keys", "length", "type", "tostring", "tonumber", "sort", "unique", "add", "reverse", "empty":
		return true
	default:
		return false
	}
}

func isCallable(name string) bool {
	switch name {
	case "select", "map", "has", "sort_by":
		return true
	default:
		return false
	}
}
