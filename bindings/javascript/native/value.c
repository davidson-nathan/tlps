#include "internal.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static napi_value text_value(napi_env env, Tlps_TextView text)
{
    napi_value result;
    if (text.data == NULL)
        text = (Tlps_TextView){"", 0u};
    if (napi_create_string_utf8(env, text.data, text.length, &result) != napi_ok)
        return NULL;
    return result;
}

static int set_text(napi_env env, napi_value object, const char* name, Tlps_TextView text)
{
    napi_value value = text_value(env, text);
    return value != NULL && napi_set_named_property(env, object, name, value) == napi_ok;
}

static int set_type_handle(napi_env env, napi_value object, const char* name, napi_value owner, const Tlps_Type* type)
{
    napi_value value;
    if (type == NULL)
        return napi_get_null(env, &value) == napi_ok && napi_set_named_property(env, object, name, value) == napi_ok;
    value = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_TYPE, (void*)type, NULL);
    return value != NULL && napi_set_named_property(env, object, name, value) == napi_ok;
}

static napi_value value_info(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result, value, owner;
    void* pointer = NULL;
    Tlps_ValueInfo data = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer))
    {
        napi_throw_type_error(env, NULL, "valueInfo expects a Value handle");
        return NULL;
    }
    if (!tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_VALUE, &owner))
        return NULL;
    data.struct_size = (uint32_t)sizeof(data);
    if (Tlps_Value_GetInfo((const Tlps_Value*)pointer, &data) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok)
        return NULL;
    napi_create_int32(env, data.category, &value);
    napi_set_named_property(env, result, "category", value);
    napi_create_uint32(env, data.flags, &value);
    napi_set_named_property(env, result, "flags", value);
    napi_create_bigint_uint64(env, data.span.start.byte_offset, &value);
    napi_set_named_property(env, result, "offset", value);
    napi_create_bigint_uint64(env, data.span.end.byte_offset, &value);
    napi_set_named_property(env, result, "endOffset", value);
    napi_create_uint32(env, data.span.start.line, &value);
    napi_set_named_property(env, result, "line", value);
    napi_create_uint32(env, data.span.start.column, &value);
    napi_set_named_property(env, result, "column", value);
    napi_create_uint32(env, data.span.end.line, &value);
    napi_set_named_property(env, result, "endLine", value);
    napi_create_uint32(env, data.span.end.column, &value);
    napi_set_named_property(env, result, "endColumn", value);
    if (!set_text(env, result, "numberLexeme", data.number_lexeme) || !set_text(env, result, "enumName", data.enum_name)
        || !set_text(env, result, "enumMember", data.enum_member)
        || !set_text(env, result, "structName", data.struct_name)
        || !set_text(env, result, "unionBranch", data.union_branch)
        || !set_text(env, result, "unionDiscriminator", data.union_discriminator)
        || !set_text(env, result, "unionDiscriminatorKey", data.union_discriminator_key)
        || !set_text(env, result, "reference", data.reference) || !set_text(env, result, "origin", data.origin)
        || !set_type_handle(env, result, "declaredType", owner, data.declared_type)
        || !set_type_handle(env, result, "resolvedType", owner, data.resolved_type)
        || !set_type_handle(env, result, "dynamicType", owner, data.dynamic_type))
        return NULL;
    napi_create_bigint_uint64(env, (uint64_t)data.union_path_count, &value);
    napi_set_named_property(env, result, "unionPathCount", value);
    napi_create_bigint_uint64(env, data.union_discriminator_span.start.byte_offset, &value);
    napi_set_named_property(env, result, "discriminatorOffset", value);
    napi_create_bigint_uint64(env, data.union_discriminator_span.end.byte_offset, &value);
    napi_set_named_property(env, result, "discriminatorEndOffset", value);
    return result;
}

static napi_value value_length(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, length = 0u;
    napi_value argv[1], result;
    void* pointer = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || Tlps_Value_Length((const Tlps_Value*)pointer, &length) != TLPS_STATUS_OK
        || napi_create_bigint_uint64(env, (uint64_t)length, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "length expects an array or object Value handle");
        return NULL;
    }
    return result;
}

static napi_value value_scalar(napi_env env, napi_callback_info callback)
{
    size_t argc = 1u;
    napi_value argv[1], result;
    void* pointer = NULL;
    Tlps_ValueInfo value_info = {0};
    if (napi_get_cb_info(env, callback, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer))
    {
        napi_throw_type_error(env, NULL, "valueScalar expects a Value handle");
        return NULL;
    }
    value_info.struct_size = (uint32_t)sizeof(value_info);
    if (Tlps_Value_GetInfo((const Tlps_Value*)pointer, &value_info) != TLPS_STATUS_OK)
        return NULL;
    switch (value_info.category)
    {
    case TLPS_VALUE_NULL:
        return napi_get_null(env, &result) == napi_ok ? result : NULL;
    case TLPS_VALUE_BOOL:
    {
        Tlps_Bool boolean = TLPS_FALSE;
        if (Tlps_Value_GetBool((const Tlps_Value*)pointer, &boolean) != TLPS_STATUS_OK)
            return NULL;
        return napi_get_boolean(env, boolean != TLPS_FALSE, &result) == napi_ok ? result : NULL;
    }
    case TLPS_VALUE_STRING:
    {
        Tlps_TextView text = {0};
        if (Tlps_Value_GetString((const Tlps_Value*)pointer, &text) != TLPS_STATUS_OK)
            return NULL;
        return text_value(env, text);
    }
    case TLPS_VALUE_NUMBER:
        return text_value(env, value_info.number_lexeme);
    default:
        napi_throw_type_error(env, NULL, "composite values do not have a scalar value");
        return NULL;
    }
}

static napi_value value_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2], owner;
    uint32_t index;
    void* pointer = NULL;
    const Tlps_Value* child = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_VALUE, &owner)
        || Tlps_Value_At((const Tlps_Value*)pointer, index, &child) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "valueAt expects a Value handle and valid array index");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)child, NULL);
}

static napi_value value_field(napi_env env, napi_callback_info info)
{
    size_t argc = 2u, length = 0u;
    napi_value argv[2], owner;
    char* name = NULL;
    void* pointer = NULL;
    const Tlps_Value* child = NULL;
    Tlps_Status status;
    napi_valuetype type;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || napi_typeof(env, argv[1], &type) != napi_ok || type != napi_string
        || napi_get_value_string_utf8(env, argv[1], NULL, 0u, &length) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "valueField expects a Value handle and field name");
        return NULL;
    }
    name = (char*)malloc(length + 1u);
    if (name == NULL)
    {
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    if (napi_get_value_string_utf8(env, argv[1], name, length + 1u, &length) != napi_ok
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_VALUE, &owner))
    {
        free(name);
        return NULL;
    }
    status = Tlps_Value_Field((const Tlps_Value*)pointer, (Tlps_TextView){name, length}, &child);
    free(name);
    if (status != TLPS_STATUS_OK)
    {
        napi_throw_error(env, NULL, "TLPS object field was not found");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)child, NULL);
}

static napi_value value_children(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, length = 0u, index;
    napi_value argv[1], owner, array;
    void* pointer = NULL;
    Tlps_ValueInfo v_info = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_VALUE, &owner)
        || ((v_info.struct_size = (uint32_t)sizeof(v_info)),
            Tlps_Value_GetInfo((const Tlps_Value*)pointer, &v_info) != TLPS_STATUS_OK)
        || Tlps_Value_Length((const Tlps_Value*)pointer, &length) != TLPS_STATUS_OK
        || napi_create_array_with_length(env, length, &array) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "children expects an array or object Value handle");
        return NULL;
    }
    for (index = 0u; index < length; ++index)
    {
        const Tlps_Value* child = NULL;
        napi_value wrapped;
        if (v_info.category == TLPS_VALUE_ARRAY)
        {
            if (Tlps_Value_At((const Tlps_Value*)pointer, index, &child) != TLPS_STATUS_OK)
                return NULL;
        }
        else if (v_info.category == TLPS_VALUE_OBJECT)
        {
            Tlps_TextView key = {0};
            if (Tlps_Value_KeyAt((const Tlps_Value*)pointer, index, &key) != TLPS_STATUS_OK
                || Tlps_Value_Field((const Tlps_Value*)pointer, key, &child) != TLPS_STATUS_OK)
                return NULL;
        }
        else
            return NULL;
        wrapped = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)child, NULL);
        if (wrapped == NULL || napi_set_element(env, array, (uint32_t)index, wrapped) != napi_ok)
            return NULL;
    }
    return array;
}

static napi_value value_key_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2];
    uint32_t index;
    void* pointer = NULL;
    Tlps_TextView key = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || Tlps_Value_KeyAt((const Tlps_Value*)pointer, index, &key) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "valueKeyAt expects an object Value and valid index");
        return NULL;
    }
    return text_value(env, key);
}

static napi_value value_field_present(napi_env env, napi_callback_info info)
{
    size_t argc = 2u, length = 0u;
    napi_value argv[2], result;
    napi_valuetype type;
    char* name = NULL;
    void* pointer = NULL;
    Tlps_Bool present = TLPS_FALSE;
    Tlps_Status status;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || napi_typeof(env, argv[1], &type) != napi_ok || type != napi_string
        || napi_get_value_string_utf8(env, argv[1], NULL, 0u, &length) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "fieldPresent expects a Value and field name");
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
    status = Tlps_Value_FieldPresent((const Tlps_Value*)pointer, (Tlps_TextView){name, length}, &present);
    free(name);
    if (status != TLPS_STATUS_OK || napi_get_boolean(env, present != TLPS_FALSE, &result) != napi_ok)
    {
        napi_throw_error(env, NULL, "fieldPresent failed");
        return NULL;
    }
    return result;
}

static napi_value value_absent_fields(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u, index;
    napi_value argv[1], result, item;
    void* pointer = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || Tlps_Value_AbsentFieldCount((const Tlps_Value*)pointer, &count) != TLPS_STATUS_OK
        || napi_create_array_with_length(env, count, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "absentFields expects a struct Value handle");
        return NULL;
    }
    for (index = 0u; index < count; ++index)
    {
        Tlps_TextView name = {0};
        if (Tlps_Value_AbsentFieldAt((const Tlps_Value*)pointer, index, &name) != TLPS_STATUS_OK
            || napi_create_string_utf8(env, name.data, name.length, &item) != napi_ok
            || napi_set_element(env, result, (uint32_t)index, item) != napi_ok)
            return NULL;
    }
    return result;
}

static napi_value value_union_path_at(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2];
    uint32_t index;
    void* pointer = NULL;
    Tlps_TextView branch = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || napi_get_value_uint32(env, argv[1], &index) != napi_ok
        || Tlps_Value_UnionPathAt((const Tlps_Value*)pointer, index, &branch) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "unionPathAt expects a Value and valid index");
        return NULL;
    }
    return text_value(env, branch);
}

static napi_value value_iterator(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], owner;
    void* pointer = NULL;
    Tlps_Iterator* iterator = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_VALUE, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_VALUE, &owner)
        || Tlps_Value_ChildrenBegin((const Tlps_Value*)pointer, &iterator) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "childrenBegin expects a Value handle");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_ITERATOR, iterator, iterator);
}

static napi_value iterator_next(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result;
    void* pointer = NULL;
    Tlps_Status status;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_ITERATOR, &pointer))
    {
        napi_throw_type_error(env, NULL, "iteratorNext expects an Iterator handle");
        return NULL;
    }
    status = Tlps_Iterator_Next((Tlps_Iterator*)pointer);
    if (status != TLPS_STATUS_OK && status != TLPS_STATUS_ITERATOR_END)
    {
        napi_throw_error(env, NULL, "TLPS iterator operation failed");
        return NULL;
    }
    napi_get_boolean(env, status == TLPS_STATUS_OK, &result);
    return result;
}

static napi_value iterator_entry(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], owner, result, key, value;
    void* pointer = NULL;
    Tlps_ValueEntry entry = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_borrowed(env, argv[0], TLPS_NAPI_ITERATOR, &pointer)
        || !tlps_napi_borrowed_document(env, argv[0], TLPS_NAPI_ITERATOR, &owner))
    {
        napi_throw_type_error(env, NULL, "iteratorEntry expects an Iterator handle");
        return NULL;
    }
    entry.struct_size = (uint32_t)sizeof(entry);
    if (Tlps_Iterator_GetEntry((const Tlps_Iterator*)pointer, &entry) != TLPS_STATUS_OK
        || napi_create_object(env, &result) != napi_ok)
        return NULL;
    key = text_value(env, entry.key);
    value = tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)entry.value, NULL);
    if (key == NULL || value == NULL || napi_set_named_property(env, result, "key", key) != napi_ok
        || napi_set_named_property(env, result, "value", value) != napi_ok)
        return NULL;
    return result;
}

napi_value tlps_napi_value_exports(napi_env env, napi_value exports)
{
    napi_property_descriptor properties[]
        = {{"valueInfo", NULL, value_info, NULL, NULL, NULL, napi_default, NULL},
           {"valueScalar", NULL, value_scalar, NULL, NULL, NULL, napi_default, NULL},
           {"valueLength", NULL, value_length, NULL, NULL, NULL, napi_default, NULL},
           {"valueAt", NULL, value_at, NULL, NULL, NULL, napi_default, NULL},
           {"valueField", NULL, value_field, NULL, NULL, NULL, napi_default, NULL},
           {"valueChildren", NULL, value_children, NULL, NULL, NULL, napi_default, NULL},
           {"valueKeyAt", NULL, value_key_at, NULL, NULL, NULL, napi_default, NULL},
           {"fieldPresent", NULL, value_field_present, NULL, NULL, NULL, napi_default, NULL},
           {"absentFields", NULL, value_absent_fields, NULL, NULL, NULL, napi_default, NULL},
           {"unionPathAt", NULL, value_union_path_at, NULL, NULL, NULL, napi_default, NULL},
           {"childrenBegin", NULL, value_iterator, NULL, NULL, NULL, napi_default, NULL},
           {"iteratorNext", NULL, iterator_next, NULL, NULL, NULL, napi_default, NULL},
           {"iteratorEntry", NULL, iterator_entry, NULL, NULL, NULL, napi_default, NULL}};
    return napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) == napi_ok
               ? exports
               : NULL;
}
