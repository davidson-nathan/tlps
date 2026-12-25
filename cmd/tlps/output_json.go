package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"sort"
	"unicode/utf8"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
)

type jsonOptions struct {
	compact, raw, sortKeys bool
	maxBytes               int64
}

type outputBuffer struct {
	bytes.Buffer
	max int64
}

func (b *outputBuffer) Write(data []byte) (int, error) {
	if int64(b.Len())+int64(len(data)) > b.max {
		return 0, errors.New("output byte limit exceeded")
	}
	return b.Buffer.Write(data)
}

func (b *outputBuffer) WriteString(value string) (int, error) {
	if int64(b.Len())+int64(len(value)) > b.max {
		return 0, errors.New("output byte limit exceeded")
	}
	return b.Buffer.WriteString(value)
}

func encodeJSONResults(w io.Writer, values []query.Value, options jsonOptions) error {
	all := outputBuffer{max: options.maxBytes}
	for _, value := range values {
		if options.raw {
			if value.Kind != query.StringKind {
				return errors.New("--raw requires string results")
			}
			if !utf8.ValidString(value.String) {
				return errors.New("string result is not valid UTF-8")
			}
			if _, err := io.WriteString(&all, value.String); err != nil {
				return err
			}
		} else {
			if err := writeJSONValue(&all, value, options.sortKeys, 0, options.compact); err != nil {
				return err
			}
		}
		if _, err := all.Write([]byte{'\n'}); err != nil {
			return err
		}
	}
	return writeLimited(w, all.Bytes(), options.maxBytes)
}

func writeJSONValue(out io.Writer, value query.Value, sortKeys bool, level int, compact bool) error {
	switch value.Kind {
	case query.NullKind:
		if _, err := io.WriteString(out, "null"); err != nil {
			return err
		}
	case query.BoolKind:
		if value.Bool {
			if _, err := io.WriteString(out, "true"); err != nil {
				return err
			}
		} else {
			if _, err := io.WriteString(out, "false"); err != nil {
				return err
			}
		}
	case query.NumberKind:
		number, err := value.Number.Canonical()
		if err != nil {
			return err
		}
		if _, err := io.WriteString(out, number); err != nil {
			return err
		}
	case query.StringKind:
		if !utf8.ValidString(value.String) {
			return errors.New("string result is not valid UTF-8")
		}
		if err := writeJSONString(out, value.String); err != nil {
			return err
		}
	case query.ArrayKind:
		if _, err := out.Write([]byte{'['}); err != nil {
			return err
		}
		for i, child := range value.Array {
			if i > 0 {
				if _, err := out.Write([]byte{','}); err != nil {
					return err
				}
			}
			if !compact {
				if _, err := out.Write([]byte{'\n'}); err != nil {
					return err
				}
				if err := writeIndent(out, level+1); err != nil {
					return err
				}
			}
			if err := writeJSONValue(out, child, sortKeys, level+1, compact); err != nil {
				return err
			}
		}
		if len(value.Array) > 0 && !compact {
			if _, err := out.Write([]byte{'\n'}); err != nil {
				return err
			}
			if err := writeIndent(out, level); err != nil {
				return err
			}
		}
		if _, err := out.Write([]byte{']'}); err != nil {
			return err
		}
	case query.ObjectKind:
		entries := append([]query.Entry(nil), value.Object...)
		if sortKeys {
			sort.SliceStable(entries, func(i, j int) bool { return entries[i].Key < entries[j].Key })
		}
		if _, err := out.Write([]byte{'{'}); err != nil {
			return err
		}
		for i, entry := range entries {
			if i > 0 {
				if _, err := out.Write([]byte{','}); err != nil {
					return err
				}
			}
			if !compact {
				if _, err := out.Write([]byte{'\n'}); err != nil {
					return err
				}
				if err := writeIndent(out, level+1); err != nil {
					return err
				}
			}
			if !utf8.ValidString(entry.Key) {
				return errors.New("object key is not valid UTF-8")
			}
			if err := writeJSONString(out, entry.Key); err != nil {
				return err
			}
			if compact {
				if _, err := out.Write([]byte{':'}); err != nil {
					return err
				}
			} else {
				if _, err := io.WriteString(out, ": "); err != nil {
					return err
				}
			}
			if err := writeJSONValue(out, entry.Value, sortKeys, level+1, compact); err != nil {
				return err
			}
		}
		if len(entries) > 0 && !compact {
			if _, err := out.Write([]byte{'\n'}); err != nil {
				return err
			}
			if err := writeIndent(out, level); err != nil {
				return err
			}
		}
		if _, err := out.Write([]byte{'}'}); err != nil {
			return err
		}
	default:
		return fmt.Errorf("cannot encode invalid value kind %d", value.Kind)
	}
	return nil
}

func writeJSONString(out io.Writer, value string) error {
	if _, err := out.Write([]byte{'"'}); err != nil {
		return err
	}
	start := 0
	for i := 0; i < len(value); i++ {
		var escaped string
		escapeStart := i
		switch value[i] {
		case '"', '\\':
			escaped = "\\" + string(value[i])
		case '\b':
			escaped = `\b`
		case '\f':
			escaped = `\f`
		case '\n':
			escaped = `\n`
		case '\r':
			escaped = `\r`
		case '\t':
			escaped = `\t`
		case '<':
			escaped = `\u003c`
		case '>':
			escaped = `\u003e`
		case '&':
			escaped = `\u0026`
		case 0, 1, 2, 3, 4, 5, 6, 7, 11, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31:
			const hex = "0123456789abcdef"
			escaped = string([]byte{'\\', 'u', '0', '0', hex[value[i]>>4], hex[value[i]&0xf]})
		case 0xe2:
			if i+2 < len(value) && value[i+1] == 0x80 && (value[i+2] == 0xa8 || value[i+2] == 0xa9) {
				escaped = `\u2028`
				if value[i+2] == 0xa9 {
					escaped = `\u2029`
				}
				i += 2
			}
		}
		if escaped != "" {
			if escapeStart > start {
				if _, err := io.WriteString(out, value[start:escapeStart]); err != nil {
					return err
				}
			}
			if _, err := io.WriteString(out, escaped); err != nil {
				return err
			}
			start = i + 1
		}
	}
	if start < len(value) {
		if _, err := io.WriteString(out, value[start:]); err != nil {
			return err
		}
	}
	_, err := out.Write([]byte{'"'})
	return err
}

func writeIndent(out io.Writer, level int) error {
	for i := 0; i < level; i++ {
		if _, err := io.WriteString(out, "  "); err != nil {
			return err
		}
	}
	return nil
}
