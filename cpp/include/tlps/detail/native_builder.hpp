#ifndef TLPS_DETAIL_NATIVE_BUILDER_HPP
#define TLPS_DETAIL_NATIVE_BUILDER_HPP

#include "tlps/document.hpp"

#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace tlps::detail
{

struct NativeType
{
    std::string name;
    std::vector<NativeType> arguments;
};

struct NativeEntry;

struct NativeValue
{
    ValueKind kind = ValueKind::Null;
    bool boolean = false;
    std::string text;
    std::vector<NativeValue> children;
    std::vector<NativeEntry> entries;
    std::string structName;
    std::string unionDiscriminator;
};

struct NativeEntry
{
    std::string first;
    NativeValue second;
};

struct NativeField
{
    std::string name;
    NativeType type;
    std::optional<NativeValue> defaultValue;
};

struct NativeEnumMember
{
    std::string name;
    NativeValue value;
};

enum class NativeSchemaKind
{
    Alias,
    Struct,
    Enum
};

struct NativeSchema
{
    NativeSchemaKind kind = NativeSchemaKind::Alias;
    std::string name;
    NativeType type;
    std::string enumUnderlying;
    std::vector<NativeField> fields;
    std::vector<NativeEnumMember> enumMembers;
};

struct NativeDocument
{
    std::string valueName;
    NativeType valueType;
    NativeValue value;
    std::vector<NativeSchema> schemas;
    Limits limits;
    bool selectDefault = false;
};

Result<Document, Diagnostic> BuildNativeDocument(NativeDocument document);
Result<ValueView, Diagnostic> BuildNativeValue(NativeDocument document);

} // namespace tlps::detail

#endif
