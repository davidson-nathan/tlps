package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
	"github.com/davidson-nathan/tlps/cmd/tlps/view"
	tlps "github.com/davidson-nathan/tlps/go"
)

type options struct {
	query, path, fromFile, name, format                  string
	nullInput, exitStatus, compact, raw, sortKeys        bool
	useName, useDefault, schema, document, help, version bool
	limits                                               tlps.Limits
	limitSet                                             map[string]bool
}

const usage = `Usage: tlps [OPTIONS] [QUERY] [PATH]

Evaluate a TLPS value query. QUERY defaults to ., and PATH defaults to stdin.
Use - as PATH to read stdin explicitly.

  -n, --null-input       evaluate with null without reading TLPS
  -f, --from-file FILE   read the query program from FILE
  -e, --exit-status      fail when the last result is false, null, or absent
  -c, --compact          emit compact JSON
  -r, --raw              emit string results without JSON quotes
  -S, --sort-keys        sort object keys in JSON output
  -o, --output FORMAT    json or tlps (default json)
      --name NAME        use one named TLPS constant as input
      --default          use the selected default constant as input
      --schema           query the schema inspection view
       --document         emit the complete canonical TLPS document (requires --output tlps)
      --limit NAME=VALUE override a documented resource limit
  --version          print build and compatibility information
  -h, --help             print this help

TLPS result output fails rather than flattening values whose type identity or
declaration dependencies cannot be preserved. Use --document to retain the
complete canonical input document.
`

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "fmt" && !containsArg(args, "--document") {
		return runFmt(args[1:], stdin, stdout, stderr)
	}
	opts, err := parseArgs(args)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "tlps: %v\n", err)
		return 2
	}
	if opts.help {
		_, _ = io.WriteString(stdout, usage)
		return 0
	}
	if opts.version {
		_, _ = fmt.Fprintln(stdout, versionText())
		return 0
	}
	if err := validateOptions(opts); err != nil {
		_, _ = fmt.Fprintf(stderr, "tlps: %v\n", err)
		return 2
	}
	if opts.fromFile != "" {
		data, err := readBounded(opts.fromFile, opts.limits.MaxInputBytes)
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "tlps: query: %v\n", err)
			return 1
		}
		opts.query = string(data)
	}
	if opts.query == "" {
		opts.query = "."
	}
	if len(opts.query) > 1<<20 {
		_, _ = fmt.Fprintln(stderr, "tlps: query: query exceeds byte limit")
		return 1
	}
	var program query.Program
	if !opts.document {
		program, err = query.Parse(opts.query)
		if err != nil {
			_, _ = fmt.Fprintln(stderr, err)
			return 1
		}
	}
	selection := view.RootSelection
	switch {
	case opts.useName:
		selection = view.NameSelection
	case opts.useDefault:
		selection = view.DefaultSelection
	case opts.schema:
		selection = view.SchemaSelection
	case opts.document:
		selection = view.DocumentSelection
	}
	result, err := view.Open(view.Options{
		Path: opts.path, Stdin: stdin, Limits: opts.limits, Selection: selection,
		Name: opts.name, NullInput: opts.nullInput,
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	if opts.document {
		if err := writeLimited(stdout, result.Canonical, opts.limits.MaxOutputBytes); err != nil {
			_, _ = fmt.Fprintf(stderr, "tlps: output: %v\n", err)
			return 1
		}
		return 0
	}
	values, err := program.EvalWithLimits(result.Value, query.Limits{
		StringBytes: int(opts.limits.MaxStringBytes),
		OutputBytes: int(opts.limits.MaxOutputBytes),
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	if opts.format == "tlps" {
		if len(values) != 1 {
			_, _ = fmt.Fprintf(stderr, "tlps: output: TLPS output requires exactly one result, got %d\n", len(values))
			return 1
		}
		data, err := encodeTLPS(values[0], opts.limits.MaxOutputBytes)
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "tlps: output: %v\n", err)
			return 1
		}
		if err := writeLimited(stdout, data, opts.limits.MaxOutputBytes); err != nil {
			_, _ = fmt.Fprintf(stderr, "tlps: output: %v\n", err)
			return 1
		}
	} else {
		if err := encodeJSONResults(stdout, values, jsonOptions{
			compact: opts.compact, raw: opts.raw, sortKeys: opts.sortKeys,
			maxBytes: opts.limits.MaxOutputBytes,
		}); err != nil {
			_, _ = fmt.Fprintf(stderr, "tlps: output: %v\n", err)
			return 1
		}
	}
	if opts.exitStatus && (len(values) == 0 || !resultTruthy(values[len(values)-1])) {
		return 1
	}
	return 0
}

func containsArg(args []string, target string) bool {
	for _, arg := range args {
		if arg == target {
			return true
		}
	}
	return false
}

func runFmt(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 1 {
		_, _ = fmt.Fprintln(stderr, "tlps: fmt accepts at most one PATH")
		return 2
	}
	path := ""
	if len(args) == 1 {
		path = args[0]
		if strings.HasPrefix(path, "-") && path != "-" {
			_, _ = fmt.Fprintf(stderr, "tlps: unknown option %q\n", path)
			return 2
		}
	}
	result, err := view.Open(view.Options{
		Path: path, Stdin: stdin, Limits: tlps.DefaultLimits(), Selection: view.DocumentSelection,
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	if err := writeLimited(stdout, result.Canonical, tlps.DefaultLimits().MaxOutputBytes); err != nil {
		_, _ = fmt.Fprintf(stderr, "tlps: output: %v\n", err)
		return 1
	}
	return 0
}

func parseArgs(args []string) (options, error) {
	o := options{format: "json", limits: tlps.DefaultLimits(), limitSet: make(map[string]bool)}
	var positional []string
	seen := make(map[string]bool)
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			positional = append(positional, args[i+1:]...)
			break
		}
		name, value, hasValue := strings.Cut(arg, "=")
		optionKey := name
		switch name {
		case "-h":
			optionKey = "--help"
		case "-n":
			optionKey = "--null-input"
		case "-e":
			optionKey = "--exit-status"
		case "-c":
			optionKey = "--compact"
		case "-r":
			optionKey = "--raw"
		case "-S":
			optionKey = "--sort-keys"
		case "-f":
			optionKey = "--from-file"
		case "-o":
			optionKey = "--output"
		}
		requireValue := func() (string, error) {
			if hasValue {
				return value, nil
			}
			if i+1 >= len(args) {
				return "", fmt.Errorf("%s requires a value", name)
			}
			i++
			return args[i], nil
		}
		if name != "--limit" {
			if seen[optionKey] {
				return o, fmt.Errorf("duplicate option %q", optionKey)
			}
			seen[optionKey] = true
		}
		switch name {
		case "-h", "--help":
			o.help = true
		case "--version":
			o.version = true
		case "-n", "--null-input":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.nullInput = true
		case "-e", "--exit-status":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.exitStatus = true
		case "-c", "--compact":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.compact = true
		case "-r", "--raw":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.raw = true
		case "-S", "--sort-keys":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.sortKeys = true
		case "--name":
			v, err := requireValue()
			if err != nil {
				return o, err
			}
			if o.useName {
				return o, fmt.Errorf("duplicate --name")
			}
			o.useName, o.name = true, v
		case "--from-file", "-f":
			v, err := requireValue()
			if err != nil {
				return o, err
			}
			if o.fromFile != "" {
				return o, fmt.Errorf("duplicate --from-file")
			}
			o.fromFile = v
		case "--output", "-o":
			v, err := requireValue()
			if err != nil {
				return o, err
			}
			if o.format != "json" {
				return o, fmt.Errorf("duplicate --output")
			}
			o.format = v
		case "--default":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.useDefault = true
		case "--schema":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.schema = true
		case "--document":
			if hasValue {
				return o, fmt.Errorf("%s does not take a value", name)
			}
			o.document = true
		case "--limit":
			v, err := requireValue()
			if err != nil {
				return o, err
			}
			key, raw, ok := strings.Cut(v, "=")
			if !ok || key == "" {
				return o, fmt.Errorf("limit must be NAME=VALUE")
			}
			if o.limitSet[key] {
				return o, fmt.Errorf("duplicate limit %q", key)
			}
			n, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || n <= 0 || n > int64(^uint(0)>>1) {
				return o, fmt.Errorf("invalid value for limit %q", key)
			}
			if err := setLimit(&o, key, int(n)); err != nil {
				return o, err
			}
			o.limitSet[key] = true
		default:
			if strings.HasPrefix(arg, "-") && arg != "-" {
				return o, fmt.Errorf("unknown option %q", arg)
			}
			positional = append(positional, arg)
		}
	}
	if len(positional) > 2 {
		return o, fmt.Errorf("expected at most QUERY and PATH")
	}
	if len(positional) > 0 {
		if o.document && len(positional) == 1 {
			o.path = positional[0]
		} else {
			o.query = positional[0]
		}
	}
	if len(positional) > 1 {
		o.path = positional[1]
	}
	return o, nil
}

func validateOptions(o options) error {
	if o.format != "json" && o.format != "tlps" {
		return fmt.Errorf("unknown output format %q", o.format)
	}
	if o.useName && o.useDefault || (o.useName || o.useDefault) && o.schema || o.document && (o.useName || o.useDefault || o.schema) {
		return errors.New("selection flags are mutually exclusive")
	}
	if o.nullInput && (o.useName || o.useDefault || o.schema || o.document) {
		return errors.New("--null-input cannot be combined with a selection flag")
	}
	if o.fromFile != "" && o.query != "" {
		return errors.New("--from-file cannot be combined with a query argument")
	}
	if o.document && (o.query != "" || o.format != "tlps" || o.compact || o.raw || o.sortKeys) {
		return errors.New("--document requires --output tlps and cannot be combined with a query or formatting flags")
	}
	if o.raw && o.format != "json" || o.compact && o.format != "json" || o.sortKeys && o.format != "json" {
		return errors.New("--raw, --compact, and --sort-keys require --output json")
	}
	if o.raw && (o.compact || o.sortKeys) {
		return errors.New("--raw cannot be combined with --compact or --sort-keys")
	}
	if o.schema && o.format == "tlps" {
		return errors.New("--schema --output tlps is unsupported because schema declarations cannot be preserved")
	}
	return nil
}

func setLimit(o *options, name string, value int) error {
	switch name {
	case "input-bytes":
		o.limits.MaxInputBytes = int64(value)
	case "output-bytes":
		o.limits.MaxOutputBytes = int64(value)
	case "tokens":
		o.limits.MaxTokens = value
	case "depth":
		o.limits.MaxDepth = value
	case "type-depth":
		o.limits.MaxTypeDepth = value
	case "type-nodes":
		o.limits.MaxTypeNodes = value
	case "declarations":
		o.limits.MaxDeclarations = value
	case "identifier-bytes":
		o.limits.MaxIdentifierBytes = value
	case "struct-fields":
		o.limits.MaxStructFields = value
	case "map-entries":
		o.limits.MaxMapEntries = value
	case "array-entries":
		o.limits.MaxArrayEntries = value
	case "string-bytes":
		o.limits.MaxStringBytes = value
	case "value-nodes":
		o.limits.MaxValueNodes = value
	case "enum-members":
		o.limits.MaxEnumMembers = value
	case "union-branches":
		o.limits.MaxUnionBranches = value
	case "conversion-nodes":
		o.limits.MaxConversionNodes = value
	case "number-digits":
		o.limits.MaxNumberDigits = value
	default:
		return fmt.Errorf("unknown limit %q", name)
	}
	return nil
}

func readBounded(path string, max int64) ([]byte, error) {
	if path == "-" {
		return nil, errors.New("query file cannot be stdin")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, max))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) == max {
		var extra [1]byte
		n, readErr := file.Read(extra[:])
		if n > 0 {
			return nil, errors.New("query file exceeds byte limit")
		}
		if readErr != nil && readErr != io.EOF {
			return nil, readErr
		}
	}
	return data, nil
}

func writeLimited(w io.Writer, data []byte, max int64) error {
	if int64(len(data)) > max {
		return errors.New("output byte limit exceeded")
	}
	for len(data) > 0 {
		n, err := w.Write(data)
		if n < 0 || n > len(data) {
			return io.ErrShortWrite
		}
		data = data[n:]
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
	}
	return nil
}

func resultTruthy(v query.Value) bool {
	return v.Kind != query.NullKind && (v.Kind != query.BoolKind || v.Bool)
}

func versionText() string {
	version := buildVersion
	if version == "" {
		if info, ok := debug.ReadBuildInfo(); ok && info.Main.Version != "" {
			version = info.Main.Version
		} else {
			version = "unknown"
		}
	}
	return fmt.Sprintf("tlps %s\ngo %s\nTLPS specification %s\nTLPS Go API revision %s", version, runtime.Version(), specificationVersion, apiRevision)
}
