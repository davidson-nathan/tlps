package view

import (
	"fmt"
	"io"

	"github.com/davidson-nathan/tlps/cmd/tlps/query"
	tlps "github.com/davidson-nathan/tlps/go"
)

type Selection uint8

const (
	RootSelection Selection = iota
	NameSelection
	DefaultSelection
	SchemaSelection
	DocumentSelection
)

type Options struct {
	Path      string
	Stdin     io.Reader
	Limits    tlps.Limits
	Selection Selection
	Name      string
	NullInput bool
}

type Result struct {
	Document   *tlps.Document
	Value      query.Value
	Canonical  []byte
	IsDocument bool
}

func Load(options Options) (*tlps.Document, error) {
	if options.Path != "" && options.Path != "-" {
		return tlps.ParseFileWithLimits(options.Path, options.Limits)
	}
	if options.Stdin == nil {
		return nil, fmt.Errorf("tlps: stdin is unavailable")
	}
	decoder := tlps.NewDecoder(options.Stdin)
	decoder.SetLimits(options.Limits)
	return decoder.Parse()
}

func Open(options Options) (Result, error) {
	if options.NullInput {
		if options.Selection != RootSelection {
			return Result{}, fmt.Errorf("tlps: null input cannot be combined with a document selection")
		}
		return Result{Value: query.Null()}, nil
	}
	doc, err := Load(options)
	if err != nil {
		return Result{}, err
	}
	result := Result{Document: doc}
	switch options.Selection {
	case RootSelection:
		result.Value, err = Convert(doc.Root())
	case NameSelection:
		if !doc.Has(options.Name) {
			return Result{}, fmt.Errorf("tlps: named value %q not found", options.Name)
		}
		result.Value, err = Convert(doc.Value(options.Name))
	case DefaultSelection:
		name, ok := doc.DefaultName()
		if !ok {
			return Result{}, fmt.Errorf("tlps: document has no default value")
		}
		result.Value, err = Convert(doc.Value(name))
	case SchemaSelection:
		result.Value, err = Schema(doc.Schema())
	case DocumentSelection:
		result.Canonical, err = doc.MarshalWithLimits(options.Limits)
		result.IsDocument = true
	default:
		return Result{}, fmt.Errorf("tlps: invalid view selection")
	}
	if err != nil {
		return Result{}, err
	}
	return result, nil
}

func Convert(source *tlps.Value) (query.Value, error) {
	if source == nil {
		return query.Value{}, fmt.Errorf("tlps: cannot convert a nil value")
	}
	position := source.Position()
	result := query.Value{
		DeclaredType:       typeName(source.DeclaredType()),
		ResolvedType:       typeName(source.Type()),
		DynamicType:        typeName(source.DynamicType()),
		StructName:         source.StructName(),
		EnumName:           source.EnumName(),
		EnumMember:         source.EnumMember(),
		UnionBranch:        source.UnionBranch(),
		UnionPath:          source.UnionPath(),
		UnionDiscriminator: source.UnionDiscriminator(),
		Reference:          source.Reference(),
		Forced:             source.IsForced(),
		Extra:              source.IsExtra(),
		Absent:             source.IsAbsent(),
		AbsentFields:       source.AbsentFields(),
		SourceLine:         position.Line,
		SourceColumn:       position.Column,
		SemanticPath:       source.Path(),
	}
	switch source.Category() {
	case tlps.CategoryNull:
		result.Kind = query.NullKind
	case tlps.CategoryBool:
		result.Kind = query.BoolKind
		result.Bool, _ = source.BoolValue()
	case tlps.CategoryString:
		result.Kind = query.StringKind
		result.String, _ = source.StringValue()
	case tlps.CategoryNumber:
		result.Kind = query.NumberKind
		number, _ := source.NumberValue()
		parsed, err := query.ParseNumber(number.String())
		if err != nil {
			return query.Value{}, fmt.Errorf("tlps: invalid retained number: %w", err)
		}
		result.Number = parsed
	case tlps.CategoryArray:
		result.Kind = query.ArrayKind
		children := source.Children()
		result.Array = make([]query.Value, len(children))
		for i, child := range children {
			value, err := Convert(child)
			if err != nil {
				return query.Value{}, err
			}
			result.Array[i] = value
		}
	case tlps.CategoryObject:
		result.Kind = query.ObjectKind
		keys := source.ObjectKeys()
		result.Object = make([]query.Entry, 0, len(keys))
		for _, key := range keys {
			child, err := Convert(source.Child(key))
			if err != nil {
				return query.Value{}, err
			}
			result.Object = append(result.Object, query.Entry{Key: key, Value: child})
		}
	default:
		return query.Value{}, fmt.Errorf("tlps: unsupported value category %q", source.Category())
	}
	return result, nil
}

func Schema(schema *tlps.Schema) (query.Value, error) {
	if schema == nil {
		return query.Object(), nil
	}
	declarations := schema.Declarations()
	entries := make([]query.Entry, 0, len(declarations))
	for _, declaration := range declarations {
		if declaration.Kind() == tlps.DeclarationConst || declaration.Kind() == tlps.DeclarationDefault {
			continue
		}
		fields := []query.Entry{
			{Key: "index", Value: integerValue(declaration.Index())},
			{Key: "kind", Value: query.String(string(declaration.Kind()))},
			{Key: "name", Value: query.String(declaration.Name())},
		}
		if declaration.Kind() == tlps.DeclarationType {
			fields = append(fields, query.Entry{Key: "type", Value: query.String(typeName(declaration.Type()))})
			fields = append(fields, query.Entry{Key: "alias", Value: query.Bool(declaration.Alias() != nil)})
			if union := declaration.Union(); union != nil {
				branches := make([]query.Value, 0, len(union.Branches()))
				for _, branch := range union.Branches() {
					branches = append(branches, query.String(typeName(branch)))
				}
				fields = append(fields,
					query.Entry{Key: "branches", Value: query.Array(branches...)},
					query.Entry{Key: "branchNames", Value: stringArray(union.BranchNames())},
					query.Entry{Key: "requiresDiscriminator", Value: query.Bool(union.RequiresDiscriminator())},
					query.Entry{Key: "discriminatorKey", Value: query.String(union.DiscriminatorKey())})
			}
		}
		if structure := declaration.Struct(); structure != nil {
			fieldsSchema := make([]query.Value, 0, len(structure.Fields()))
			for _, field := range structure.Fields() {
				item := query.Object(
					query.Entry{Key: "name", Value: query.String(field.Name())},
					query.Entry{Key: "type", Value: query.String(typeName(field.Type()))},
					query.Entry{Key: "required", Value: query.Bool(field.Required())},
					query.Entry{Key: "optional", Value: query.Bool(field.Optional())},
					query.Entry{Key: "hasDefault", Value: query.Bool(field.HasDefault())},
				)
				if field.HasDefault() {
					value, err := Convert(field.Default())
					if err != nil {
						return query.Value{}, err
					}
					item.Object = append(item.Object, query.Entry{Key: "default", Value: value})
				}
				fieldsSchema = append(fieldsSchema, item)
			}
			fields = append(fields, query.Entry{Key: "fields", Value: query.Array(fieldsSchema...)})
		}
		if enumeration := declaration.Enum(); enumeration != nil {
			members := make([]query.Value, 0, len(enumeration.Members()))
			for _, member := range enumeration.Members() {
				value, err := Convert(member.Value())
				if err != nil {
					return query.Value{}, err
				}
				members = append(members, query.Object(
					query.Entry{Key: "name", Value: query.String(member.Name())},
					query.Entry{Key: "value", Value: value}))
			}
			fields = append(fields,
				query.Entry{Key: "underlying", Value: query.String(typeName(enumeration.UnderlyingType()))},
				query.Entry{Key: "members", Value: query.Array(members...)})
		}
		entries = append(entries, query.Entry{Key: declaration.Name(), Value: query.Object(fields...)})
	}
	return query.Object(entries...), nil
}

func typeName(typ *tlps.Type) string {
	if typ == nil {
		return ""
	}
	return typ.String()
}

func stringArray(values []string) query.Value {
	items := make([]query.Value, len(values))
	for i, value := range values {
		items[i] = query.String(value)
	}
	return query.Array(items...)
}

func integerValue(value int) query.Value {
	number, _ := query.Numeric(fmt.Sprintf("%d", value))
	return number
}
