package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
)

func encodeTLPS(value query.Value, maxBytes int64) ([]byte, error) {
	if identityPath, found := identityValue(value, ""); found {
		if identityPath == "" {
			identityPath = "/"
		}
		return nil, fmt.Errorf("cannot preserve TLPS identity at %s: selected TLPS API cannot provide declaration dependency closure", identityPath)
	}
	var body bytes.Buffer
	if err := writeTLPSValue(&body, value); err != nil {
		return nil, err
	}
	var output bytes.Buffer
	output.WriteString("const result = ")
	output.Write(body.Bytes())
	output.WriteString(";\n")
	if int64(output.Len()) > maxBytes {
		return nil, errors.New("output byte limit exceeded")
	}
	return output.Bytes(), nil
}

func identityValue(value query.Value, path string) (string, bool) {
	if value.StructName != "" || value.EnumName != "" || value.EnumMember != "" ||
		value.UnionBranch != "" || len(value.UnionPath) != 0 || value.UnionDiscriminator != "" ||
		value.Reference != "" {
		return path, true
	}
	for i, child := range value.Array {
		if foundPath, found := identityValue(child, fmt.Sprintf("%s/%d", path, i)); found {
			return foundPath, true
		}
	}
	for _, entry := range value.Object {
		if foundPath, found := identityValue(entry.Value, path+"/"+escapePath(entry.Key)); found {
			return foundPath, true
		}
	}
	return "", false
}

func escapePath(value string) string {
	value = strings.ReplaceAll(value, "~", "~0")
	return strings.ReplaceAll(value, "/", "~1")
}

func writeTLPSValue(out *bytes.Buffer, value query.Value) error {
	switch value.Kind {
	case query.NullKind:
		out.WriteString("null")
	case query.BoolKind:
		if value.Bool {
			out.WriteString("true")
		} else {
			out.WriteString("false")
		}
	case query.NumberKind:
		number, err := value.Number.Canonical()
		if err != nil {
			return err
		}
		out.WriteString(number)
	case query.StringKind:
		if !utf8.ValidString(value.String) {
			return errors.New("string result is not valid UTF-8")
		}
		quoted, err := json.Marshal(value.String)
		if err != nil {
			return err
		}
		out.Write(quoted)
	case query.ArrayKind:
		out.WriteByte('[')
		for i, child := range value.Array {
			if i > 0 {
				out.WriteString(", ")
			}
			if err := writeTLPSValue(out, child); err != nil {
				return err
			}
		}
		out.WriteByte(']')
	case query.ObjectKind:
		out.WriteByte('{')
		for i, entry := range value.Object {
			if i > 0 {
				out.WriteString(", ")
			}
			if !utf8.ValidString(entry.Key) {
				return errors.New("object key is not valid UTF-8")
			}
			quoted, err := json.Marshal(entry.Key)
			if err != nil {
				return err
			}
			out.Write(quoted)
			out.WriteString(": ")
			if err := writeTLPSValue(out, entry.Value); err != nil {
				return err
			}
		}
		out.WriteByte('}')
	default:
		return fmt.Errorf("cannot encode invalid value kind %d", value.Kind)
	}
	return nil
}
