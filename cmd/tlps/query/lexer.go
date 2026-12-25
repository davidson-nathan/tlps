package query

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

type position struct{ offset, line, column int }
type token struct {
	kind, text string
	pos        position
}

type diagnostic struct {
	Pos     position
	Message string
}

func (e *diagnostic) Error() string {
	return fmt.Sprintf("tlps: query %d:%d: %s", e.Pos.line, e.Pos.column, e.Message)
}

func lex(source string) ([]token, error) {
	if len(source) > 1<<20 {
		return nil, &diagnostic{position{0, 1, 1}, "query exceeds byte limit"}
	}
	var out []token
	i, line, col := 0, 1, 1
	advance := func() {
		if source[i] == '\n' {
			line++
			col = 1
		} else {
			col++
		}
		i++
	}
	for i < len(source) {
		c := source[i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			advance()
			continue
		}
		pos := position{i, line, col}
		if c == '"' {
			start := i
			advance()
			escaped := false
			for i < len(source) {
				if source[i] == '\n' || source[i] == '\r' {
					return nil, &diagnostic{pos, "newline in string literal"}
				}
				if source[i] == '"' && !escaped {
					advance()
					break
				}
				if source[i] == '\\' && !escaped {
					escaped = true
				} else {
					escaped = false
				}
				advance()
			}
			if i == len(source) && source[i-1] != '"' {
				return nil, &diagnostic{pos, "unterminated string literal"}
			}
			value, err := strconv.Unquote(source[start:i])
			if err != nil {
				return nil, &diagnostic{pos, "invalid string literal"}
			}
			out = append(out, token{"string", value, pos})
			continue
		}
		if isStart(c) {
			start := i
			for i < len(source) && isContinue(source[i]) {
				advance()
			}
			out = append(out, token{"ident", source[start:i], pos})
			continue
		}
		if c >= '0' && c <= '9' || c == '-' && i+1 < len(source) && source[i+1] >= '0' && source[i+1] <= '9' {
			start := i
			if source[i] == '-' {
				advance()
			}
			for i < len(source) && (source[i] >= '0' && source[i] <= '9' || source[i] == '_') {
				advance()
			}
			if i < len(source) && source[i] == '.' {
				advance()
				for i < len(source) && (source[i] >= '0' && source[i] <= '9' || source[i] == '_') {
					advance()
				}
			}
			if i < len(source) && (source[i] == 'e' || source[i] == 'E') {
				advance()
				if i < len(source) && (source[i] == '+' || source[i] == '-') {
					advance()
				}
				for i < len(source) && (source[i] >= '0' && source[i] <= '9' || source[i] == '_') {
					advance()
				}
			}
			n := source[start:i]
			if !validNumber(n) {
				return nil, &diagnostic{pos, "invalid number " + strconv.Quote(n)}
			}
			out = append(out, token{"number", n, pos})
			continue
		}
		if strings.ContainsRune(".|,+()[]{}:", rune(c)) {
			advance()
			out = append(out, token{string(c), string(c), pos})
			continue
		}
		if strings.ContainsRune("=!<>", rune(c)) {
			advance()
			op := string(c)
			if i < len(source) && source[i] == '=' {
				op += "="
				advance()
			}
			if op == "=" {
				return nil, &diagnostic{pos, "unsupported operator ="}
			}
			out = append(out, token{"op", op, pos})
			continue
		}
		if c >= utf8.RuneSelf {
			return nil, &diagnostic{pos, "identifiers and syntax must use ASCII"}
		}
		return nil, &diagnostic{pos, fmt.Sprintf("unexpected character %q", c)}
	}
	out = append(out, token{"eof", "", position{i, line, col}})
	return out, nil
}
func isStart(c byte) bool    { return c == '_' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' }
func isContinue(c byte) bool { return isStart(c) || c >= '0' && c <= '9' }
