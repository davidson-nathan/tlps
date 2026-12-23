#include "internal.h"

#include <stdint.h>
#include <stdlib.h>

static int set_text(napi_env env, napi_value object, const char* key, Tlps_TextView text)
{
    napi_value value;
    if (text.data == NULL)
        text = (Tlps_TextView){"", 0u};
    return napi_create_string_utf8(env, text.data, text.length, &value) == napi_ok
           && napi_set_named_property(env, object, key, value) == napi_ok;
}

static int set_handle(
    napi_env env, napi_value object, const char* key, napi_value owner, TlpsNapiHandleKind kind, const void* pointer
)
{
    napi_value value;
    if (pointer == NULL)
        return napi_get_null(env, &value) == napi_ok && napi_set_named_property(env, object, key, value) == napi_ok;
    value = tlps_napi_wrap_borrowed(env, owner, kind, (void*)pointer, NULL);
    return value != NULL && napi_set_named_property(env, object, key, value) == napi_ok;
}

static napi_value schema_type_count(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u;
    napi_value argv[1], result;
    void* schema = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_SCHEMA, &schema)
        || Tlps_Schema_TypeCount((const Tlps_Schema*)schema, &count) != TLPS_STATUS_OK
        || napi_create_bigint_uint64(env, (uint64_t)count, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "schemaTypeCount expects a Schema handle");
        return NULL;
    }
    return result;
}

static napi_value schema_type_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2], owner;
    uint32_t index;
    void* schema = NULL;
    const Tlps_Type* type = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_SCHEMA, &schema)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_SCHEMA, &owner)
        || Tlps_Schema_TypeAt((const Tlps_Schema*)schema, index, &type) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "schemaTypeAt expects a Schema and valid index");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_TYPE, (void*)type, NULL);
}

static napi_value schema_find_type(napi_env env, napi_callback_info info)
{
    size_t argc = 2u, length = 0u;
    napi_value argv[2], owner;
    napi_valuetype input_type;
    char* name = NULL;
    void* schema = NULL;
    const Tlps_Type* type = NULL;
    Tlps_Status status;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_SCHEMA, &schema)
        || napi_typeof(env, argv[1], &input_type) != napi_ok || input_type != napi_string
        || napi_get_value_string_utf8(env, argv[1], NULL, 0u, &length) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_SCHEMA, &owner))
    {
        napi_throw_type_error(env, NULL, "schemaFindType expects a Schema and type name");
        return NULL;
    }
    name = (char*)malloc(length + 1u);
    if (name == NULL)
    {
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    if (napi_get_value_string_utf8(env, argv[1], name, length + 1u, &length) != napi_ok)
    {
        free(name);
        return NULL;
    }
    status = Tlps_Schema_FindType((const Tlps_Schema*)schema, (Tlps_TextView){name, length}, &type);
    free(name);
    if (status != TLPS_STATUS_OK)
    {
        napi_throw_error(env, NULL, "TLPS type was not found");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_TYPE, (void*)type, NULL);
}

static napi_value type_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, index;
    napi_value argv[1], owner, result, item;
    void* pointer = NULL;
    Tlps_TypeInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_TYPE, &owner))
    {
        napi_throw_type_error(env, NULL, "typeInfo expects a Type handle");
        return NULL;
    }
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_Type_GetInfo((const Tlps_Type*)pointer, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok)
        return NULL;
    napi_create_int32(env, data.kind, &item);
    napi_set_named_property(env, result, "kind", item);
    napi_create_uint32(env, data.flags, &item);
    napi_set_named_property(env, result, "flags", item);
    if (!set_text(env, result, "name", data.name) || !set_text(env, result, "identity", data.identity)
        || !set_text(env, result, "canonical", data.canonical)
        || !set_text(env, result, "discriminatorKey", data.discriminator_key)
        || !set_handle(env, result, "underlying", owner, TLPS_NAPI_TYPE, data.underlying))
        return NULL;
    napi_create_uint32(env, (uint32_t)data.argument_count, &item);
    napi_set_named_property(env, result, "argumentCount", item);
    napi_create_uint32(env, (uint32_t)data.branch_count, &item);
    napi_set_named_property(env, result, "branchCount", item);
    napi_get_boolean(env, data.requires_discriminator != TLPS_FALSE, &item);
    napi_set_named_property(env, result, "requiresDiscriminator", item);
    {
        napi_value arguments, branches;
        if (napi_create_array_with_length(env, data.argument_count, &arguments) != napi_ok
            || napi_create_array_with_length(env, data.branch_count, &branches) != napi_ok)
            return NULL;
        for (index = 0u; index < data.argument_count; ++index)
        {
            const Tlps_Type* argument = NULL;
            if (Tlps_Type_ArgumentAt((const Tlps_Type*)pointer, index, &argument) != TLPS_STATUS_OK)
                return NULL;
            item = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_TYPE, (void*)argument, NULL);
            if (item == NULL || napi_set_element(env, arguments, (uint32_t)index, item) != napi_ok)
                return NULL;
        }
        for (index = 0u; index < data.branch_count; ++index)
        {
            const Tlps_Type* branch = NULL;
            if (Tlps_Type_BranchAt((const Tlps_Type*)pointer, index, &branch) != TLPS_STATUS_OK)
                return NULL;
            item = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_TYPE, (void*)branch, NULL);
            if (item == NULL || napi_set_element(env, branches, (uint32_t)index, item) != napi_ok)
                return NULL;
        }
        napi_set_named_property(env, result, "arguments", arguments);
        napi_set_named_property(env, result, "branches", branches);
    }
    return result;
}

static napi_value type_field_count(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u;
    napi_value argv[1], result;
    void* type = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &type)
        || Tlps_Type_FieldCount((const Tlps_Type*)type, &count) != TLPS_STATUS_OK
        || napi_create_bigint_uint64(env, (uint64_t)count, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "typeFieldCount expects a Type handle");
        return NULL;
    }
    return result;
}

static napi_value type_field_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2], owner;
    uint32_t index;
    void* type = NULL;
    const Tlps_Field* field = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &type)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_TYPE, &owner)
        || Tlps_Type_FieldAt((const Tlps_Type*)type, index, &field) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "typeFieldAt expects a Type and valid index");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_FIELD, (void*)field, NULL);
}

static napi_value field_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], owner, result, item;
    void* pointer = NULL;
    Tlps_FieldInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_FIELD, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_FIELD, &owner))
    {
        napi_throw_type_error(env, NULL, "fieldInfo expects a Field handle");
        return NULL;
    }
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_Field_GetInfo((const Tlps_Field*)pointer, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok || !set_text(env, result, "name", data.name)
        || !set_handle(env, result, "type", owner, TLPS_NAPI_TYPE, data.type))
        return NULL;
    napi_get_boolean(env, data.required != TLPS_FALSE, &item);
    napi_set_named_property(env, result, "required", item);
    napi_get_boolean(env, data.optional != TLPS_FALSE, &item);
    napi_set_named_property(env, result, "optional", item);
    napi_get_boolean(env, data.has_default != TLPS_FALSE, &item);
    napi_set_named_property(env, result, "hasDefault", item);
    if (data.default_value != NULL
        && !set_handle(env, result, "defaultValue", owner, TLPS_NAPI_VALUE, data.default_value))
        return NULL;
    return result;
}

static napi_value type_enum_count(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u;
    napi_value argv[1], result;
    void* type = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &type)
        || Tlps_Type_EnumMemberCount((const Tlps_Type*)type, &count) != TLPS_STATUS_OK
        || napi_create_bigint_uint64(env, (uint64_t)count, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "enumMemberCount expects a Type handle");
        return NULL;
    }
    return result;
}

static napi_value type_enum_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2], owner;
    uint32_t index;
    void* type = NULL;
    const Tlps_EnumMember* member = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &type)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_TYPE, &owner)
        || Tlps_Type_EnumMemberAt((const Tlps_Type*)type, index, &member) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "enumMemberAt expects a Type and valid index");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_ENUM_MEMBER, (void*)member, NULL);
}

static napi_value enum_member_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result, item, owner;
    void* pointer = NULL;
    Tlps_EnumMemberInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_ENUM_MEMBER, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_ENUM_MEMBER, &owner))
    {
        napi_throw_type_error(env, NULL, "enumMemberInfo expects an EnumMember handle");
        return NULL;
    }
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_EnumMember_GetInfo((const Tlps_EnumMember*)pointer, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok || !set_text(env, result, "name", data.name))
        return NULL;
    item = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)data.value, NULL);
    if (item == NULL || napi_set_named_property(env, result, "value", item) != napi_ok)
        return NULL;
    return result;
}

static napi_value declaration_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result, item, owner;
    void* pointer = NULL;
    Tlps_DeclarationInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_DECLARATION, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_DECLARATION, &owner))
    {
        napi_throw_type_error(env, NULL, "declarationInfo expects a Declaration handle");
        return NULL;
    }
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_Declaration_GetInfo((const Tlps_Declaration*)pointer, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok || !set_text(env, result, "name", data.name)
        || !set_text(env, result, "reference", data.reference))
        return NULL;
    napi_create_int32(env, data.kind, &item);
    napi_set_named_property(env, result, "kind", item);
    napi_create_bigint_uint64(env, (uint64_t)data.index, &item);
    napi_set_named_property(env, result, "index", item);
    napi_create_bigint_uint64(env, (uint64_t)data.dependency_count, &item);
    napi_set_named_property(env, result, "dependencyCount", item);
    if (!set_handle(env, result, "declaredType", owner, TLPS_NAPI_TYPE, data.declared_type)
        || !set_handle(env, result, "resolvedType", owner, TLPS_NAPI_TYPE, data.resolved_type)
        || !set_handle(env, result, "value", owner, TLPS_NAPI_VALUE, data.value))
        return NULL;
    return result;
}

static napi_value declaration_dependency_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2];
    uint32_t index;
    void* declaration = NULL;
    Tlps_TextView name = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_DECLARATION, &declaration)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || Tlps_Declaration_DependencyAt((const Tlps_Declaration*)declaration, index, &name) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "declarationDependencyAt expects a Declaration and valid index");
        return NULL;
    }
    {
        napi_value value;
        if (napi_create_string_utf8(env, name.data, name.length, &value) != napi_ok)
            return NULL;
        return value;
    }
}

static napi_value type_union_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result, value;
    void* type = NULL;
    Tlps_UnionInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_TYPE, &type))
    {
        napi_throw_type_error(env, NULL, "typeUnionInfo expects a Type handle");
        return NULL;
    }
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_Type_GetUnionInfo((const Tlps_Type*)type, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok
        || !set_text(env, result, "discriminatorKey", data.discriminator_key))
        return NULL;
    napi_create_uint32(env, data.flags, &value);
    napi_set_named_property(env, result, "flags", value);
    napi_create_uint32(env, (uint32_t)data.branch_count, &value);
    napi_set_named_property(env, result, "branchCount", value);
    napi_get_boolean(env, (data.flags & TLPS_UNION_FLAG_DISCRIMINATOR_REQUIRED) != 0u, &value);
    napi_set_named_property(env, result, "requiresDiscriminator", value);
    return result;
}

static napi_value schema_declarations(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u, index;
    napi_value argv[1], owner, array;
    void* schema = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_SCHEMA, &schema)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_SCHEMA, &owner)
        || Tlps_Schema_DeclarationCount((const Tlps_Schema*)schema, &count) != TLPS_STATUS_OK
        || napi_create_array_with_length(env, count, &array) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "schemaDeclarations expects a Schema handle");
        return NULL;
    }
    for (index = 0u; index < count; ++index)
    {
        const Tlps_Declaration* declaration = NULL;
        napi_value value;
        if (Tlps_Schema_DeclarationAt((const Tlps_Schema*)schema, index, &declaration) != TLPS_STATUS_OK)
            return NULL;
        value = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_DECLARATION, (void*)declaration, NULL);
        if (value == NULL || napi_set_element(env, array, (uint32_t)index, value) != napi_ok)
            return NULL;
    }
    return array;
}

napi_value tlps_napi_schema_exports(napi_env env, napi_value exports)
{
    napi_property_descriptor properties[]
        = {{"schemaTypeCount", NULL, schema_type_count, NULL, NULL, NULL, napi_default, NULL},
           {"schemaTypeAt", NULL, schema_type_at, NULL, NULL, NULL, napi_default, NULL},
           {"schemaFindType", NULL, schema_find_type, NULL, NULL, NULL, napi_default, NULL},
           {"typeInfo", NULL, type_info, NULL, NULL, NULL, napi_default, NULL},
           {"typeFieldCount", NULL, type_field_count, NULL, NULL, NULL, napi_default, NULL},
           {"typeFieldAt", NULL, type_field_at, NULL, NULL, NULL, napi_default, NULL},
           {"fieldInfo", NULL, field_info, NULL, NULL, NULL, napi_default, NULL},
           {"typeEnumMemberCount", NULL, type_enum_count, NULL, NULL, NULL, napi_default, NULL},
           {"typeEnumMemberAt", NULL, type_enum_at, NULL, NULL, NULL, napi_default, NULL},
           {"enumMemberInfo", NULL, enum_member_info, NULL, NULL, NULL, napi_default, NULL},
           {"declarationInfo", NULL, declaration_info, NULL, NULL, NULL, napi_default, NULL},
           {"declarationDependencyAt", NULL, declaration_dependency_at, NULL, NULL, NULL, napi_default, NULL},
           {"typeUnionInfo", NULL, type_union_info, NULL, NULL, NULL, napi_default, NULL},
           {"schemaDeclarations", NULL, schema_declarations, NULL, NULL, NULL, napi_default, NULL}};
    return napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) == napi_ok
               ? exports
               : NULL;
}
