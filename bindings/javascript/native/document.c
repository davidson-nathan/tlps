#include "internal.h"

#include <stdint.h>
#include <stdlib.h>

static int get_text(napi_env env, napi_value value, char** text, size_t* length)
{
    napi_valuetype type;
    if (napi_typeof(env, value, &type) != napi_ok || type != napi_string
        || napi_get_value_string_utf8(env, value, NULL, 0u, length) != napi_ok)
        return 0;
    *text = (char*)malloc(*length + 1u);
    if (*text == NULL)
        return 0;
    return napi_get_value_string_utf8(env, value, *text, *length + 1u, length) == napi_ok;
}

static napi_value document_root_handle(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1];
    TlpsNapiDocumentHandle* document = NULL;
    const Tlps_Value* value = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_Root(document->document, &value) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "rootHandle expects an open Document");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, argv[0], TLPS_NAPI_VALUE, (void*)value, NULL);
}

static napi_value document_value_handle(napi_env env, napi_callback_info info)
{
    size_t argc = 2u, length = 0u;
    napi_value argv[2];
    char* name = NULL;
    TlpsNapiDocumentHandle* document = NULL;
    const Tlps_Value* value = NULL;
    Tlps_Status status;
    napi_value result;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || !tlps_napi_get_document(env, argv[0], &document) || !get_text(env, argv[1], &name, &length))
    {
        free(name);
        napi_throw_type_error(env, NULL, "valueHandle expects a Document and a string name");
        return NULL;
    }
    status = Tlps_Document_Value(document->document, (Tlps_TextView){name, length}, &value);
    free(name);
    if (status != TLPS_STATUS_OK)
    {
        napi_throw_error(env, NULL, "TLPS value was not found");
        return NULL;
    }
    result = tlps_napi_wrap_borrowed(env, argv[0], TLPS_NAPI_VALUE, (void*)value, NULL);
    return result;
}

static napi_value document_schema_handle(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1];
    TlpsNapiDocumentHandle* document = NULL;
    const Tlps_Schema* schema = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_Schema(document->document, &schema) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "schemaHandle expects an open Document");
        return NULL;
    }
    return tlps_napi_wrap_borrowed(env, argv[0], TLPS_NAPI_SCHEMA, (void*)schema, NULL);
}

static napi_value document_names(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u, index;
    napi_value argv[1], array;
    TlpsNapiDocumentHandle* document = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_NameCount(document->document, &count) != TLPS_STATUS_OK
        || napi_create_array_with_length(env, count, &array) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "names expects an open Document");
        return NULL;
    }
    for (index = 0u; index < count; ++index)
    {
        Tlps_TextView name = {0};
        napi_value value;
        if (Tlps_Document_NameAt(document->document, index, &name) != TLPS_STATUS_OK
            || napi_create_string_utf8(env, name.data, name.length, &value) != napi_ok
            || napi_set_element(env, array, (uint32_t)index, value) != napi_ok)
            return NULL;
    }
    return array;
}

static napi_value document_default_name(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result;
    TlpsNapiDocumentHandle* document = NULL;
    Tlps_TextView name = {0};
    Tlps_Bool present = TLPS_FALSE;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_DefaultName(document->document, &name, &present) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "defaultName expects an open Document");
        return NULL;
    }
    if (present == TLPS_FALSE)
        return napi_get_null(env, &result) == napi_ok ? result : NULL;
    return napi_create_string_utf8(env, name.data, name.length, &result) == napi_ok ? result : NULL;
}

static napi_value document_default_value(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], owner, result;
    TlpsNapiDocumentHandle* document = NULL;
    const Tlps_Value* value = NULL;
    Tlps_Status status;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document))
    {
        napi_throw_type_error(env, NULL, "defaultValue expects an open Document");
        return NULL;
    }
    status = Tlps_Document_Default(document->document, &value);
    if (status == TLPS_STATUS_NOT_FOUND)
        return napi_get_null(env, &result) == napi_ok ? result : NULL;
    if (status != TLPS_STATUS_OK)
        return NULL;
    owner = argv[0];
    return tlps_napi_wrap_borrowed(env, owner, TLPS_NAPI_VALUE, (void*)value, NULL);
}

static napi_value document_source(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result;
    TlpsNapiDocumentHandle* document = NULL;
    Tlps_ByteView source = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_Source(document->document, &source) != TLPS_STATUS_OK)
    {
        napi_throw_type_error(env, NULL, "source expects an open Document");
        return NULL;
    }
    return napi_create_string_utf8(env, (const char*)source.data, source.length, &result) == napi_ok ? result : NULL;
}

static napi_value document_declarations(napi_env env, napi_callback_info info)
{
    size_t argc = 1u, count = 0u, index;
    napi_value argv[1], array;
    TlpsNapiDocumentHandle* document = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || !tlps_napi_get_document(env, argv[0], &document)
        || Tlps_Document_DeclarationCount(document->document, &count) != TLPS_STATUS_OK
        || napi_create_array_with_length(env, count, &array) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "declarations expects an open Document");
        return NULL;
    }
    for (index = 0u; index < count; ++index)
    {
        const Tlps_Declaration* declaration = NULL;
        napi_value item;
        if (Tlps_Document_DeclarationAt(document->document, index, &declaration) != TLPS_STATUS_OK)
            return NULL;
        item = tlps_napi_wrap_borrowed(env, argv[0], TLPS_NAPI_DECLARATION, (void*)declaration, NULL);
        if (item == NULL || napi_set_element(env, array, (uint32_t)index, item) != napi_ok)
            return NULL;
    }
    return array;
}

static int set_limit(napi_env env, napi_value object, const char* name, uint64_t value)
{
    napi_value result;
    return napi_create_bigint_uint64(env, value, &result) == napi_ok
           && napi_set_named_property(env, object, name, result) == napi_ok;
}

static napi_value context_limits(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], external, result, exponent;
    bool tagged = false;
    TlpsNapiContextOwner* owner = NULL;
    Tlps_Limits limits = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || napi_check_object_type_tag(env, argv[0], &tlps_napi_context_tag, &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, argv[0], "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&owner) != napi_ok || owner == NULL || owner->state == NULL
        || napi_create_object(env, &result) != napi_ok)
    {
        napi_throw_type_error(env, NULL, "contextLimits expects an open Context");
        return NULL;
    }
    limits.struct_size = (uint32_t)sizeof(limits);
    if (Tlps_Context_GetLimits(owner->state->context, &limits) != TLPS_STATUS_OK)
        return NULL;
#define TLPS_LIMIT_PROPERTY(field)                                                                                     \
    if (!set_limit(env, result, "max_" #field, limits.max_##field))                                                    \
    return NULL
    TLPS_LIMIT_PROPERTY(input_bytes);
    TLPS_LIMIT_PROPERTY(output_bytes);
    TLPS_LIMIT_PROPERTY(tokens);
    TLPS_LIMIT_PROPERTY(depth);
    TLPS_LIMIT_PROPERTY(type_depth);
    TLPS_LIMIT_PROPERTY(type_nodes);
    TLPS_LIMIT_PROPERTY(declarations);
    TLPS_LIMIT_PROPERTY(identifier_bytes);
    TLPS_LIMIT_PROPERTY(struct_fields);
    TLPS_LIMIT_PROPERTY(map_entries);
    TLPS_LIMIT_PROPERTY(array_entries);
    TLPS_LIMIT_PROPERTY(string_bytes);
    TLPS_LIMIT_PROPERTY(key_bytes);
    TLPS_LIMIT_PROPERTY(value_nodes);
    TLPS_LIMIT_PROPERTY(enum_members);
    TLPS_LIMIT_PROPERTY(union_branches);
    TLPS_LIMIT_PROPERTY(total_struct_fields);
    TLPS_LIMIT_PROPERTY(total_enum_members);
    TLPS_LIMIT_PROPERTY(total_union_branches);
    TLPS_LIMIT_PROPERTY(total_array_entries);
    TLPS_LIMIT_PROPERTY(total_map_entries);
    TLPS_LIMIT_PROPERTY(const_reference_work);
    TLPS_LIMIT_PROPERTY(reference_work);
    TLPS_LIMIT_PROPERTY(validation_work);
    TLPS_LIMIT_PROPERTY(union_work);
    TLPS_LIMIT_PROPERTY(diagnostics);
    TLPS_LIMIT_PROPERTY(diagnostic_records);
    TLPS_LIMIT_PROPERTY(related_spans);
    TLPS_LIMIT_PROPERTY(conversion_nodes);
    TLPS_LIMIT_PROPERTY(number_digits);
#undef TLPS_LIMIT_PROPERTY
    if (napi_create_bigint_int64(env, limits.max_number_exponent, &exponent) != napi_ok
        || napi_set_named_property(env, result, "max_number_exponent", exponent) != napi_ok)
        return NULL;
    return result;
}

napi_value tlps_napi_document_exports(napi_env env, napi_value exports)
{
    napi_property_descriptor properties[]
        = {{"rootHandle", NULL, document_root_handle, NULL, NULL, NULL, napi_default, NULL},
           {"valueHandle", NULL, document_value_handle, NULL, NULL, NULL, napi_default, NULL},
           {"schemaHandle", NULL, document_schema_handle, NULL, NULL, NULL, napi_default, NULL},
           {"documentNames", NULL, document_names, NULL, NULL, NULL, napi_default, NULL},
           {"defaultName", NULL, document_default_name, NULL, NULL, NULL, napi_default, NULL},
           {"defaultValue", NULL, document_default_value, NULL, NULL, NULL, napi_default, NULL},
           {"source", NULL, document_source, NULL, NULL, NULL, napi_default, NULL},
           {"declarations", NULL, document_declarations, NULL, NULL, NULL, napi_default, NULL}};
    if (napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) != napi_ok)
        return NULL;
    {
        napi_property_descriptor context_property
            = {"contextLimits", NULL, context_limits, NULL, NULL, NULL, napi_default, NULL};
        if (napi_define_properties(env, exports, 1u, &context_property) != napi_ok)
            return NULL;
    }
    return exports;
}
