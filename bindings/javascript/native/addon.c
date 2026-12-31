#include <node_api.h>
#include <tlps/abi.h>
#include <tlps/document.h>
#include <tlps/encode.h>
#include <tlps/diagnostic.h>
#include <tlps/value.h>
#include "internal.h"
#include <stdint.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

typedef struct AddonState
{
    napi_ref exports_ref;
} AddonState;

typedef struct InputCallbackState
{
    napi_env env;
    napi_value callback;
    napi_value receiver;
    napi_value exception;
    bool failed;
} InputCallbackState;

const napi_type_tag tlps_napi_document_tag = {0x4d6c8fa6d3504ec1ULL, 0x9d98ad7269f1b012ULL};
const napi_type_tag tlps_napi_context_tag = {0x15963f1442884f9aULL, 0xaf9f6c16e3fe8d47ULL};
const napi_type_tag tlps_napi_handle_tags[]
    = {{0x112363fe50194001ULL, 0x9b37bc0d8a410001ULL}, {0x112363fe50194002ULL, 0x9b37bc0d8a410002ULL},
       {0x112363fe50194003ULL, 0x9b37bc0d8a410003ULL}, {0x112363fe50194004ULL, 0x9b37bc0d8a410004ULL},
       {0x112363fe50194005ULL, 0x9b37bc0d8a410005ULL}, {0x112363fe50194006ULL, 0x9b37bc0d8a410006ULL},
       {0x112363fe50194007ULL, 0x9b37bc0d8a410007ULL}};

void tlps_napi_context_release(TlpsNapiContextState* state)
{
    if (state == NULL || state->references == 0u)
        return;
    --state->references;
    if (state->references == 0u)
    {
        if (state->context != NULL)
            (void)Tlps_Context_Release(state->context);
        free(state);
    }
}

static void context_owner_finalize(napi_env env, void* data, void* hint)
{
    TlpsNapiContextOwner* owner = (TlpsNapiContextOwner*)data;
    (void)env;
    (void)hint;
    if (owner != NULL)
    {
        tlps_napi_context_release(owner->state);
        free(owner);
    }
}

static napi_status set_native_handle(napi_env env, napi_value object, napi_value external)
{
    napi_property_descriptor property = {"_handle", NULL, NULL, NULL, NULL, external, napi_default, NULL};
    return napi_define_properties(env, object, 1u, &property);
}

static void document_release_resources(napi_env env, TlpsNapiDocumentHandle* handle);

static napi_value make_context_object(napi_env env, TlpsNapiContextState* state)
{
    TlpsNapiContextOwner* owner = (TlpsNapiContextOwner*)calloc(1u, sizeof(*owner));
    napi_value wrapper, external;
    if (owner == NULL)
    {
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    ++state->references;
    owner->state = state;
    if (napi_create_external(env, owner, context_owner_finalize, NULL, &external) != napi_ok)
    {
        context_owner_finalize(env, owner, NULL);
        return NULL;
    }
    if (napi_create_object(env, &wrapper) != napi_ok || set_native_handle(env, wrapper, external) != napi_ok
        || napi_type_tag_object(env, wrapper, &tlps_napi_context_tag) != napi_ok)
        return NULL;
    return wrapper;
}

static int get_context_owner(napi_env env, napi_value value, TlpsNapiContextOwner** out_owner)
{
    bool tagged = false;
    napi_value external;
    *out_owner = NULL;
    return napi_check_object_type_tag(env, value, &tlps_napi_context_tag, &tagged) == napi_ok && tagged
           && napi_get_named_property(env, value, "_handle", &external) == napi_ok
           && napi_get_value_external(env, external, (void**)out_owner) == napi_ok && *out_owner != NULL
           && (*out_owner)->state != NULL;
}

static void borrowed_finalize(napi_env env, void* data, void* hint)
{
    TlpsNapiBorrowedHandle* handle = (TlpsNapiBorrowedHandle*)data;
    (void)hint;
    if (handle != NULL)
    {
        if (handle->iterator != NULL)
            (void)Tlps_Iterator_Release(handle->iterator);
        if (handle->document_native != NULL && handle->document_native->borrowed_count != 0u)
        {
            --handle->document_native->borrowed_count;
            if (handle->document_native->closed && handle->document_native->borrowed_count == 0u)
                document_release_resources(env, handle->document_native);
        }
        if (handle->document_anchor != NULL)
            (void)napi_delete_reference(env, handle->document_anchor);
        free(handle);
    }
}

int tlps_napi_get_document(napi_env env, napi_value value, TlpsNapiDocumentHandle** out)
{
    bool tagged = false;
    napi_value external;
    *out = NULL;
    return napi_check_object_type_tag(env, value, &tlps_napi_document_tag, &tagged) == napi_ok && tagged
           && napi_get_named_property(env, value, "_handle", &external) == napi_ok
           && napi_get_value_external(env, external, (void**)out) == napi_ok && *out != NULL && (*out)->document != NULL
           && !(*out)->closed;
}

int tlps_napi_get_borrowed(napi_env env, napi_value value, TlpsNapiHandleKind kind, void** out)
{
    bool tagged = false;
    napi_value external;
    TlpsNapiBorrowedHandle* handle = NULL;
    if (kind < TLPS_NAPI_VALUE || kind > TLPS_NAPI_ITERATOR)
        return 0;
    if (napi_check_object_type_tag(env, value, &tlps_napi_handle_tags[kind - 1], &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, value, "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&handle) != napi_ok || handle == NULL || handle->kind != kind
        || handle->document_native == NULL || handle->document_native->closed)
        return 0;
    *out = handle->pointer;
    return 1;
}

int tlps_napi_borrowed_document(napi_env env, napi_value value, TlpsNapiHandleKind kind, napi_value* out)
{
    bool tagged = false;
    napi_value external;
    TlpsNapiBorrowedHandle* handle = NULL;
    if (kind < TLPS_NAPI_VALUE || kind > TLPS_NAPI_ITERATOR
        || napi_check_object_type_tag(env, value, &tlps_napi_handle_tags[kind - 1], &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, value, "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&handle) != napi_ok || handle == NULL || handle->kind != kind
        || handle->document_anchor == NULL)
        return 0;
    return napi_get_reference_value(env, handle->document_anchor, out) == napi_ok;
}

napi_value tlps_napi_wrap_borrowed(
    napi_env env, napi_value document, TlpsNapiHandleKind kind, void* pointer, Tlps_Iterator* iterator
)
{
    TlpsNapiBorrowedHandle* handle;
    TlpsNapiDocumentHandle* document_handle = NULL;
    napi_value wrapper, external;
    if (kind < TLPS_NAPI_VALUE || kind > TLPS_NAPI_ITERATOR || pointer == NULL)
    {
        if (iterator != NULL)
            (void)Tlps_Iterator_Release(iterator);
        napi_throw_type_error(env, NULL, "Invalid borrowed TLPS handle");
        return NULL;
    }
    handle = (TlpsNapiBorrowedHandle*)calloc(1u, sizeof(*handle));
    if (handle == NULL)
    {
        if (iterator != NULL)
            (void)Tlps_Iterator_Release(iterator);
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    handle->kind = kind;
    handle->pointer = pointer;
    handle->iterator = iterator;
    if (!tlps_napi_get_document(env, document, &document_handle))
    {
        free(handle);
        if (iterator != NULL)
            (void)Tlps_Iterator_Release(iterator);
        napi_throw_error(env, NULL, "Cannot create a borrowed handle for a closed Document");
        return NULL;
    }
    ++document_handle->borrowed_count;
    handle->document_native = document_handle;
    if (napi_create_reference(env, document, 1u, &handle->document_anchor) != napi_ok)
    {
        borrowed_finalize(env, handle, NULL);
        return NULL;
    }
    if (napi_create_external(env, handle, borrowed_finalize, NULL, &external) != napi_ok)
    {
        borrowed_finalize(env, handle, NULL);
        return NULL;
    }
    if (napi_create_object(env, &wrapper) != napi_ok || set_native_handle(env, wrapper, external) != napi_ok
        || napi_type_tag_object(env, wrapper, &tlps_napi_handle_tags[kind - 1]) != napi_ok)
        return NULL;
    return wrapper;
}

static void addon_state_finalize(napi_env env, void* data, void* hint)
{
    AddonState* state = (AddonState*)data;
    (void)hint;
    if (state != NULL)
    {
        if (state->exports_ref != NULL)
            (void)napi_delete_reference(env, state->exports_ref);
        free(state);
    }
}

static void document_release_resources(napi_env env, TlpsNapiDocumentHandle* handle)
{
    if (handle->document != NULL)
    {
        (void)Tlps_Document_Release(handle->document);
        handle->document = NULL;
    }
    tlps_napi_context_release(handle->context);
    handle->context = NULL;
    if (handle->context_anchor != NULL)
    {
        (void)napi_delete_reference(env, handle->context_anchor);
        handle->context_anchor = NULL;
    }
}

static void document_finalize(napi_env env, void* data, void* hint)
{
    TlpsNapiDocumentHandle* handle = (TlpsNapiDocumentHandle*)data;
    (void)hint;
    if (handle != NULL)
    {
        document_release_resources(env, handle);
        free(handle);
    }
}

static napi_value throw_status(napi_env env, Tlps_Status status)
{
    Tlps_StatusInfo info = {0};
    char message[256];
    info.struct_size = (uint32_t)sizeof(info);
    if (Tlps_Status_GetInfo(status, &info) == TLPS_STATUS_OK && info.name.data != NULL)
    {
        size_t length = info.name.length < sizeof(message) - 1u ? info.name.length : sizeof(message) - 1u;
        memcpy(message, info.name.data, length);
        message[length] = '\0';
        napi_throw_error(env, NULL, message);
    }
    else
        napi_throw_error(env, NULL, "TLPS operation failed");
    return NULL;
}

static int read_limit_value(napi_env env, napi_value source, const char* name, uint64_t* target)
{
    bool lossless = false;
    napi_value value;
    napi_valuetype type;
    if (napi_get_named_property(env, source, name, &value) != napi_ok || napi_typeof(env, value, &type) != napi_ok)
        return 0;
    if (type == napi_bigint)
        return napi_get_value_bigint_uint64(env, value, target, &lossless) == napi_ok && lossless;
    if (type == napi_number)
    {
        double number;
        if (napi_get_value_double(env, value, &number) != napi_ok || number != number || number < 0.0
            || number > 9007199254740991.0 || number != (double)(uint64_t)number)
            return 0;
        *target = (uint64_t)number;
        return 1;
    }
    return 0;
}

static int read_limit(napi_env env, napi_value source, const char* name, uint64_t* target)
{
    bool present = false;
    if (napi_has_named_property(env, source, name, &present) != napi_ok)
        return 0;
    return !present || read_limit_value(env, source, name, target);
}

static int read_limit_alias(
    napi_env env, napi_value source, const char* first_name, const char* second_name, uint64_t* first_target,
    uint64_t* second_target
)
{
    bool first_present = false;
    bool second_present = false;
    uint64_t value;
    if (napi_has_named_property(env, source, first_name, &first_present) != napi_ok
        || napi_has_named_property(env, source, second_name, &second_present) != napi_ok
        || (first_present && second_present))
        return 0;
    if (!first_present && !second_present)
        return 1;
    if (!read_limit_value(env, source, first_present ? first_name : second_name, &value))
        return 0;
    *first_target = value;
    *second_target = value;
    return 1;
}

static int read_boolean(napi_env env, napi_value source, const char* name, uint32_t flag, uint32_t* flags)
{
    bool present = false;
    bool enabled = false;
    napi_value value;
    napi_valuetype type;
    if (napi_has_named_property(env, source, name, &present) != napi_ok || !present)
        return 1;
    if (napi_get_named_property(env, source, name, &value) != napi_ok || napi_typeof(env, value, &type) != napi_ok
        || type != napi_boolean || napi_get_value_bool(env, value, &enabled) != napi_ok)
        return 0;
    if (enabled)
        *flags |= flag;
    return 1;
}

static int read_signed_limit(napi_env env, napi_value source, const char* name, int64_t* target)
{
    bool present = false;
    bool lossless = false;
    napi_value value;
    napi_valuetype type;
    if (napi_has_named_property(env, source, name, &present) != napi_ok || !present)
        return 1;
    if (napi_get_named_property(env, source, name, &value) != napi_ok || napi_typeof(env, value, &type) != napi_ok)
        return 0;
    if (type == napi_bigint)
        return napi_get_value_bigint_int64(env, value, target, &lossless) == napi_ok && lossless;
    if (type == napi_number)
    {
        double number;
        if (napi_get_value_double(env, value, &number) != napi_ok || number != number || number < -9007199254740991.0
            || number > 9007199254740991.0 || number != (double)(int64_t)number)
            return 0;
        *target = (int64_t)number;
        return 1;
    }
    return 0;
}

static napi_value diagnostic_array(napi_env env, Tlps_DiagnosticList* list)
{
    size_t count = 0u, index;
    napi_value array;
    if (napi_create_array(env, &array) != napi_ok || Tlps_DiagnosticList_Count(list, &count) != TLPS_STATUS_OK)
        return NULL;
    for (index = 0u; index < count; ++index)
    {
        const Tlps_Diagnostic* diagnostic = NULL;
        Tlps_DiagnosticInfo info = {0};
        napi_value item, value;
        if (Tlps_DiagnosticList_At(list, index, &diagnostic) != TLPS_STATUS_OK)
            return NULL;
        info.struct_size = (uint32_t)sizeof(info);
        if (Tlps_Diagnostic_GetInfo(diagnostic, &info) != TLPS_STATUS_OK || napi_create_object(env, &item) != napi_ok)
            return NULL;
        napi_create_int32(env, info.code, &value);
        napi_set_named_property(env, item, "code", value);
        napi_create_int32(env, info.severity, &value);
        napi_set_named_property(env, item, "severity", value);
        napi_create_int32(env, info.phase, &value);
        napi_set_named_property(env, item, "phase", value);
        napi_create_uint32(env, info.primary_span.start.line, &value);
        napi_set_named_property(env, item, "line", value);
        napi_create_uint32(env, info.primary_span.start.column, &value);
        napi_set_named_property(env, item, "column", value);
        napi_create_bigint_uint64(env, info.primary_span.start.byte_offset, &value);
        napi_set_named_property(env, item, "offset", value);
        napi_create_bigint_uint64(env, info.primary_span.end.byte_offset, &value);
        napi_set_named_property(env, item, "endOffset", value);
        napi_create_uint32(env, info.primary_span.end.line, &value);
        napi_set_named_property(env, item, "endLine", value);
        napi_create_uint32(env, info.primary_span.end.column, &value);
        napi_set_named_property(env, item, "endColumn", value);
        napi_create_string_utf8(env, info.message.data, info.message.length, &value);
        napi_set_named_property(env, item, "message", value);
        napi_create_string_utf8(env, info.path.data == NULL ? "" : info.path.data, info.path.length, &value);
        napi_set_named_property(env, item, "path", value);
        napi_create_string_utf8(env, info.origin.data == NULL ? "" : info.origin.data, info.origin.length, &value);
        napi_set_named_property(env, item, "origin", value);
        {
            napi_value related;
            uint32_t related_index;
            if (napi_create_array_with_length(env, info.related_count, &related) != napi_ok)
                return NULL;
            for (related_index = 0u; related_index < info.related_count; ++related_index)
            {
                Tlps_RelatedSpan span = {0};
                napi_value item_span, field;
                span.struct_size = (uint32_t)sizeof(span);
                if (Tlps_Diagnostic_GetRelated(diagnostic, related_index, &span) != TLPS_STATUS_OK
                    || napi_create_object(env, &item_span) != napi_ok)
                    return NULL;
                napi_create_bigint_uint64(env, span.span.start.byte_offset, &field);
                napi_set_named_property(env, item_span, "offset", field);
                napi_create_bigint_uint64(env, span.span.end.byte_offset, &field);
                napi_set_named_property(env, item_span, "endOffset", field);
                napi_create_uint32(env, span.span.start.line, &field);
                napi_set_named_property(env, item_span, "line", field);
                napi_create_uint32(env, span.span.start.column, &field);
                napi_set_named_property(env, item_span, "column", field);
                napi_create_uint32(env, span.span.end.line, &field);
                napi_set_named_property(env, item_span, "endLine", field);
                napi_create_uint32(env, span.span.end.column, &field);
                napi_set_named_property(env, item_span, "endColumn", field);
                napi_create_string_utf8(env, span.label.data == NULL ? "" : span.label.data, span.label.length, &field);
                napi_set_named_property(env, item_span, "label", field);
                napi_set_element(env, related, related_index, item_span);
            }
            napi_set_named_property(env, item, "related", related);
        }
        napi_set_element(env, array, (uint32_t)index, item);
    }
    return array;
}

static napi_value parse_document(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2];
    napi_valuetype input_type;
    size_t length = 0u;
    char* input = NULL;
    TlpsNapiDocumentHandle* handle = NULL;
    napi_value result, external;
    Tlps_Status status;
    Tlps_Limits limits = {0};
    Tlps_ParseOptions parse_options = {0};
    Tlps_DiagnosticList* diagnostics = NULL;
    TlpsNapiContextOwner* provided_context = NULL;
    napi_value context_value = NULL;

    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1u || argc > 2u
        || napi_typeof(env, argv[0], &input_type) != napi_ok || input_type != napi_string)
    {
        napi_throw_type_error(env, NULL, "parse expects one string argument");
        return NULL;
    }
    if (napi_get_value_string_utf8(env, argv[0], NULL, 0u, &length) != napi_ok)
        return NULL;
    input = (char*)malloc(length + 1u);
    handle = (TlpsNapiDocumentHandle*)calloc(1u, sizeof(*handle));
    if (input == NULL || handle == NULL)
    {
        free(input);
        free(handle);
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    if (napi_get_value_string_utf8(env, argv[0], input, length + 1u, &length) != napi_ok)
    {
        free(input);
        free(handle);
        return NULL;
    }
    if (Tlps_Limits_Init(&limits) != TLPS_STATUS_OK || Tlps_ParseOptions_Init(&parse_options) != TLPS_STATUS_OK)
    {
        free(input);
        free(handle);
        return throw_status(env, TLPS_STATUS_INTERNAL_ERROR);
    }
    if (argc == 2u)
    {
        napi_value limits_object;
        napi_valuetype options_type, limits_type = napi_undefined;
        bool has_context = false;
        if (napi_typeof(env, argv[1], &options_type) != napi_ok)
        {
            free(input);
            free(handle);
            return NULL;
        }
        if (options_type == napi_undefined)
            limits_object = NULL;
        else if (options_type != napi_object
                 || napi_get_named_property(env, argv[1], "limits", &limits_object) != napi_ok
                 || napi_typeof(env, limits_object, &limits_type) != napi_ok
                 || (limits_type != napi_object && limits_type != napi_undefined))
        {
            free(input);
            free(handle);
            napi_throw_type_error(env, NULL, "parse options must contain a limits object");
            return NULL;
        }
        if (options_type == napi_object && limits_type == napi_undefined)
            limits_object = NULL;
        if (options_type == napi_object && napi_has_named_property(env, argv[1], "context", &has_context) != napi_ok)
        {
            free(input);
            free(handle);
            return NULL;
        }
        if (has_context)
        {
            if (napi_get_named_property(env, argv[1], "context", &context_value) != napi_ok
                || !get_context_owner(env, context_value, &provided_context))
            {
                free(input);
                free(handle);
                napi_throw_type_error(env, NULL, "context must be an open native Context");
                return NULL;
            }
        }
        if (limits_object != NULL
            && (!read_limit(env, limits_object, "max_input_bytes", &limits.max_input_bytes)
                || !read_limit(env, limits_object, "max_output_bytes", &limits.max_output_bytes)
                || !read_limit(env, limits_object, "max_tokens", &limits.max_tokens)
                || !read_limit(env, limits_object, "max_depth", &limits.max_depth)
                || !read_limit(env, limits_object, "max_type_depth", &limits.max_type_depth)
                || !read_limit(env, limits_object, "max_type_nodes", &limits.max_type_nodes)
                || !read_limit(env, limits_object, "max_declarations", &limits.max_declarations)
                || !read_limit(env, limits_object, "max_identifier_bytes", &limits.max_identifier_bytes)
                || !read_limit(env, limits_object, "max_struct_fields", &limits.max_struct_fields)
                || !read_limit(env, limits_object, "max_map_entries", &limits.max_map_entries)
                || !read_limit(env, limits_object, "max_array_entries", &limits.max_array_entries)
                || !read_limit(env, limits_object, "max_string_bytes", &limits.max_string_bytes)
                || !read_limit(env, limits_object, "max_key_bytes", &limits.max_key_bytes)
                || !read_limit(env, limits_object, "max_value_nodes", &limits.max_value_nodes)
                || !read_limit(env, limits_object, "max_enum_members", &limits.max_enum_members)
                || !read_limit(env, limits_object, "max_union_branches", &limits.max_union_branches)
                || !read_limit(env, limits_object, "max_total_struct_fields", &limits.max_total_struct_fields)
                || !read_limit(env, limits_object, "max_total_enum_members", &limits.max_total_enum_members)
                || !read_limit(env, limits_object, "max_total_union_branches", &limits.max_total_union_branches)
                || !read_limit(env, limits_object, "max_total_array_entries", &limits.max_total_array_entries)
                || !read_limit(env, limits_object, "max_total_map_entries", &limits.max_total_map_entries)
                || !read_limit_alias(
                    env, limits_object, "max_const_reference_work", "max_reference_work",
                    &limits.max_const_reference_work, &limits.max_reference_work
                )
                || !read_limit(env, limits_object, "max_validation_work", &limits.max_validation_work)
                || !read_limit(env, limits_object, "max_union_work", &limits.max_union_work)
                || !read_limit_alias(
                    env, limits_object, "max_diagnostics", "max_diagnostic_records", &limits.max_diagnostics,
                    &limits.max_diagnostic_records
                )
                || !read_limit(env, limits_object, "max_related_spans", &limits.max_related_spans)
                || !read_limit(env, limits_object, "max_conversion_nodes", &limits.max_conversion_nodes)
                || !read_limit(env, limits_object, "max_number_digits", &limits.max_number_digits)
                || !read_signed_limit(env, limits_object, "max_number_exponent", &limits.max_number_exponent)))
        {
            free(input);
            free(handle);
            napi_throw_range_error(env, NULL, "limits must be non-negative safe integer numbers or BigInts");
            return NULL;
        }
        parse_options.limits = &limits;
    }
    if (provided_context != NULL)
    {
        handle->context = provided_context->state;
        ++handle->context->references;
        if (napi_create_reference(env, context_value, 1u, &handle->context_anchor) != napi_ok)
            status = TLPS_STATUS_OUT_OF_MEMORY;
        else
            status = TLPS_STATUS_OK;
    }
    else
    {
        TlpsNapiContextState* state = (TlpsNapiContextState*)calloc(1u, sizeof(*state));
        if (state == NULL)
            status = TLPS_STATUS_OUT_OF_MEMORY;
        else
        {
            state->references = 1u;
            status = Tlps_Context_Create(NULL, &state->context);
            if (status == TLPS_STATUS_OK)
            {
                handle->context = state;
                context_value = make_context_object(env, state);
                if (context_value == NULL
                    || napi_create_reference(env, context_value, 1u, &handle->context_anchor) != napi_ok)
                    status = TLPS_STATUS_OUT_OF_MEMORY;
            }
            else
                free(state);
        }
    }
    if (status == TLPS_STATUS_OK)
    {
        Tlps_ByteView bytes = {(const uint8_t*)input, length};
        status = Tlps_Document_ParseMemory(
            handle->context->context, bytes, &parse_options, &handle->document, &diagnostics
        );
    }
    free(input);
    if (status != TLPS_STATUS_OK)
    {
        document_finalize(env, handle, NULL);
        if (diagnostics != NULL)
        {
            napi_value error, data, message, name, error_status;
            const char* message_text
                = status == TLPS_STATUS_PARSE_ERROR ? "TLPS document contains diagnostics" : "TLPS parse failed";
            if (napi_create_string_utf8(env, message_text, NAPI_AUTO_LENGTH, &message) != napi_ok
                || napi_create_error(env, NULL, message, &error) != napi_ok
                || napi_create_string_utf8(env, "DiagnosticError", NAPI_AUTO_LENGTH, &name) != napi_ok)
            {
                (void)Tlps_DiagnosticList_Release(diagnostics);
                return NULL;
            }
            data = diagnostic_array(env, diagnostics);
            if (data != NULL)
                napi_set_named_property(env, error, "diagnostics", data);
            napi_set_named_property(env, error, "name", name);
            napi_create_int32(env, status, &error_status);
            napi_set_named_property(env, error, "status", error_status);
            (void)Tlps_DiagnosticList_Release(diagnostics);
            napi_throw(env, error);
            return NULL;
        }
        return throw_status(env, status);
    }
    if (diagnostics != NULL)
        (void)Tlps_DiagnosticList_Release(diagnostics);
    if (napi_create_external(env, handle, document_finalize, NULL, &external) != napi_ok)
    {
        document_finalize(env, handle, NULL);
        return NULL;
    }
    if (napi_create_object(env, &result) != napi_ok || set_native_handle(env, result, external) != napi_ok
        || napi_type_tag_object(env, result, &tlps_napi_document_tag) != napi_ok)
        return NULL;
    return result;
}

static Tlps_Status
input_read_trampoline(void* user_data, uint8_t* destination, size_t capacity, size_t* out_length, Tlps_Bool* out_end)
{
    InputCallbackState* state = (InputCallbackState*)user_data;
    napi_value result;
    napi_valuetype type;
    napi_status napi_status_value;
    bool is_buffer = false;
    if (state == NULL || destination == NULL || out_length == NULL || out_end == NULL)
        return TLPS_STATUS_INVALID_ARGUMENT;
    *out_length = 0u;
    *out_end = TLPS_FALSE;
    if (capacity == 0u)
        return TLPS_STATUS_CALLBACK_ERROR;
    napi_status_value = napi_call_function(state->env, state->receiver, state->callback, 0u, NULL, &result);
    if (napi_status_value != napi_ok)
    {
        bool pending = false;
        if (napi_is_exception_pending(state->env, &pending) == napi_ok && pending)
        {
            (void)napi_get_and_clear_last_exception(state->env, &state->exception);
            state->failed = true;
        }
        return TLPS_STATUS_CALLBACK_ERROR;
    }
    if (napi_typeof(state->env, result, &type) != napi_ok)
        return TLPS_STATUS_CALLBACK_ERROR;
    if (type == napi_null || type == napi_undefined)
    {
        *out_end = TLPS_TRUE;
        return TLPS_STATUS_OK;
    }
    if (napi_is_buffer(state->env, result, &is_buffer) != napi_ok)
        return TLPS_STATUS_CALLBACK_ERROR;
    if (is_buffer)
    {
        void* data = NULL;
        size_t length = 0u;
        if (napi_get_buffer_info(state->env, result, &data, &length) != napi_ok || data == NULL || length == 0u
            || length > capacity)
            return TLPS_STATUS_CALLBACK_ERROR;
        memcpy(destination, data, length);
        *out_length = length;
        return TLPS_STATUS_OK;
    }
    {
        bool is_typed_array = false;
        napi_typedarray_type array_type;
        size_t length = 0u, offset = 0u;
        void* data = NULL;
        napi_value arraybuffer;
        if (napi_is_typedarray(state->env, result, &is_typed_array) != napi_ok || !is_typed_array
            || napi_get_typedarray_info(state->env, result, &array_type, &length, &data, &arraybuffer, &offset)
                   != napi_ok
            || array_type != napi_uint8_array || data == NULL || length == 0u || length > capacity)
            return TLPS_STATUS_CALLBACK_ERROR;
        memcpy(destination, data, length);
        *out_length = length;
    }
    return TLPS_STATUS_OK;
}

static napi_value parse_callback(napi_env env, napi_callback_info info)
{
    size_t argc = 3u;
    napi_value argv[3], context_value = NULL, result, external;
    napi_valuetype type;
    InputCallbackState callback_state = {0};
    TlpsNapiContextState* context = NULL;
    TlpsNapiContextOwner* provided_context = NULL;
    TlpsNapiDocumentHandle* document = NULL;
    Tlps_DiagnosticList* diagnostics = NULL;
    Tlps_Limits limits = {0};
    Tlps_ParseOptions parse_options = {0};
    Tlps_Status status;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1u || argc > 3u
        || napi_typeof(env, argv[0], &type) != napi_ok || type != napi_function)
    {
        napi_throw_type_error(env, NULL, "parseCallback expects a synchronous read function");
        return NULL;
    }
    if (Tlps_Limits_Init(&limits) != TLPS_STATUS_OK || Tlps_ParseOptions_Init(&parse_options) != TLPS_STATUS_OK)
        return throw_status(env, TLPS_STATUS_INTERNAL_ERROR);
    if (argc == 3u)
    {
        napi_valuetype options_type, limits_type;
        napi_value limits_object;
        if (napi_typeof(env, argv[2], &options_type) != napi_ok || options_type != napi_object
            || napi_get_named_property(env, argv[2], "limits", &limits_object) != napi_ok
            || napi_typeof(env, limits_object, &limits_type) != napi_ok
            || (limits_type != napi_object && limits_type != napi_undefined))
        {
            napi_throw_type_error(env, NULL, "parseCallback options must contain a limits object");
            return NULL;
        }
        if (limits_type == napi_object
            && (!read_limit(env, limits_object, "max_input_bytes", &limits.max_input_bytes)
                || !read_limit(env, limits_object, "max_output_bytes", &limits.max_output_bytes)
                || !read_limit(env, limits_object, "max_tokens", &limits.max_tokens)
                || !read_limit(env, limits_object, "max_depth", &limits.max_depth)
                || !read_limit(env, limits_object, "max_type_depth", &limits.max_type_depth)
                || !read_limit(env, limits_object, "max_type_nodes", &limits.max_type_nodes)
                || !read_limit(env, limits_object, "max_declarations", &limits.max_declarations)
                || !read_limit(env, limits_object, "max_identifier_bytes", &limits.max_identifier_bytes)
                || !read_limit(env, limits_object, "max_struct_fields", &limits.max_struct_fields)
                || !read_limit(env, limits_object, "max_map_entries", &limits.max_map_entries)
                || !read_limit(env, limits_object, "max_array_entries", &limits.max_array_entries)
                || !read_limit(env, limits_object, "max_string_bytes", &limits.max_string_bytes)
                || !read_limit(env, limits_object, "max_key_bytes", &limits.max_key_bytes)
                || !read_limit(env, limits_object, "max_value_nodes", &limits.max_value_nodes)
                || !read_limit(env, limits_object, "max_enum_members", &limits.max_enum_members)
                || !read_limit(env, limits_object, "max_union_branches", &limits.max_union_branches)
                || !read_limit(env, limits_object, "max_total_struct_fields", &limits.max_total_struct_fields)
                || !read_limit(env, limits_object, "max_total_enum_members", &limits.max_total_enum_members)
                || !read_limit(env, limits_object, "max_total_union_branches", &limits.max_total_union_branches)
                || !read_limit(env, limits_object, "max_total_array_entries", &limits.max_total_array_entries)
                || !read_limit(env, limits_object, "max_total_map_entries", &limits.max_total_map_entries)
                || !read_limit_alias(
                    env, limits_object, "max_const_reference_work", "max_reference_work",
                    &limits.max_const_reference_work, &limits.max_reference_work
                )
                || !read_limit(env, limits_object, "max_validation_work", &limits.max_validation_work)
                || !read_limit(env, limits_object, "max_union_work", &limits.max_union_work)
                || !read_limit_alias(
                    env, limits_object, "max_diagnostics", "max_diagnostic_records", &limits.max_diagnostics,
                    &limits.max_diagnostic_records
                )
                || !read_limit(env, limits_object, "max_related_spans", &limits.max_related_spans)
                || !read_limit(env, limits_object, "max_conversion_nodes", &limits.max_conversion_nodes)
                || !read_limit(env, limits_object, "max_number_digits", &limits.max_number_digits)
                || !read_signed_limit(env, limits_object, "max_number_exponent", &limits.max_number_exponent)))
        {
            napi_throw_range_error(env, NULL, "limits must be non-negative safe integer numbers or BigInts");
            return NULL;
        }
        if (limits_type == napi_object)
            parse_options.limits = &limits;
    }
    document = (TlpsNapiDocumentHandle*)calloc(1u, sizeof(*document));
    if (document == NULL)
    {
        free(document);
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    if (argc >= 2u)
    {
        napi_valuetype context_type;
        if (napi_typeof(env, argv[1], &context_type) != napi_ok)
        {
            free(document);
            return NULL;
        }
        if (context_type != napi_undefined && !get_context_owner(env, argv[1], &provided_context))
        {
            free(document);
            napi_throw_type_error(env, NULL, "parseCallback context must be an open Context");
            return NULL;
        }
    }
    if (provided_context != NULL)
    {
        context = provided_context->state;
        ++context->references;
        context_value = argv[1];
    }
    else
    {
        context = (TlpsNapiContextState*)calloc(1u, sizeof(*context));
        if (context == NULL)
        {
            free(document);
            napi_throw_error(env, NULL, "Out of memory");
            return NULL;
        }
        context->references = 1u;
        status = Tlps_Context_Create(NULL, &context->context);
        if (status != TLPS_STATUS_OK)
        {
            free(context);
            free(document);
            return throw_status(env, status);
        }
        context_value = make_context_object(env, context);
        if (context_value == NULL)
        {
            tlps_napi_context_release(context);
            free(document);
            return NULL;
        }
    }
    document->context = context;
    document->document = NULL;
    if (napi_create_reference(env, context_value, 1u, &document->context_anchor) != napi_ok)
    {
        document_finalize(env, document, NULL);
        return NULL;
    }
    callback_state.env = env;
    callback_state.callback = argv[0];
    if (napi_get_undefined(env, &callback_state.receiver) != napi_ok)
    {
        document_finalize(env, document, NULL);
        return NULL;
    }
    status = Tlps_Document_ParseCallback(
        context->context, input_read_trampoline, &callback_state, &parse_options, &document->document, &diagnostics
    );
    if (status != TLPS_STATUS_OK)
    {
        document_finalize(env, document, NULL);
        if (callback_state.failed)
        {
            if (diagnostics != NULL)
                (void)Tlps_DiagnosticList_Release(diagnostics);
            napi_throw(env, callback_state.exception);
            return NULL;
        }
        if (diagnostics != NULL)
        {
            napi_value error, message, records, name, error_status;
            if (napi_create_string_utf8(env, "TLPS document contains diagnostics", NAPI_AUTO_LENGTH, &message)
                    != napi_ok
                || napi_create_error(env, NULL, message, &error) != napi_ok
                || napi_create_string_utf8(env, "DiagnosticError", NAPI_AUTO_LENGTH, &name) != napi_ok)
            {
                (void)Tlps_DiagnosticList_Release(diagnostics);
                return NULL;
            }
            records = diagnostic_array(env, diagnostics);
            if (records != NULL)
                napi_set_named_property(env, error, "diagnostics", records);
            napi_set_named_property(env, error, "name", name);
            napi_create_int32(env, status, &error_status);
            napi_set_named_property(env, error, "status", error_status);
            (void)Tlps_DiagnosticList_Release(diagnostics);
            napi_throw(env, error);
            return NULL;
        }
        return throw_status(env, status);
    }
    if (diagnostics != NULL)
        (void)Tlps_DiagnosticList_Release(diagnostics);
    if (napi_create_external(env, document, document_finalize, NULL, &external) != napi_ok)
    {
        document_finalize(env, document, NULL);
        return NULL;
    }
    if (napi_create_object(env, &result) != napi_ok || set_native_handle(env, result, external) != napi_ok
        || napi_type_tag_object(env, result, &tlps_napi_document_tag) != napi_ok)
        return NULL;
    return result;
}

static napi_value canonical_document(napi_env env, napi_callback_info info)
{
    size_t argc = 2u;
    napi_value argv[2], result;
    TlpsNapiDocumentHandle* handle = NULL;
    Tlps_EncodedBuffer* encoded = NULL;
    Tlps_ByteView bytes = {0};
    Tlps_Status status;
    Tlps_EncodeOptions options = {0};
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1u || argc > 2u)
    {
        napi_throw_type_error(env, NULL, "canonical expects a parsed document");
        return NULL;
    }
    {
        bool tagged = false;
        if (napi_check_object_type_tag(env, argv[0], &tlps_napi_document_tag, &tagged) != napi_ok || !tagged
            || napi_get_named_property(env, argv[0], "_handle", &result) != napi_ok
            || napi_get_value_external(env, result, (void**)&handle) != napi_ok || handle == NULL
            || handle->document == NULL || handle->closed)
        {
            napi_throw_type_error(env, NULL, "Invalid document handle");
            return NULL;
        }
    }
    (void)Tlps_EncodeOptions_Init(&options);
    if (argc == 2u)
    {
        napi_valuetype options_type;
        if (napi_typeof(env, argv[1], &options_type) != napi_ok || options_type != napi_object)
        {
            napi_throw_type_error(env, NULL, "canonical options must be an object");
            return NULL;
        }
        if (!read_boolean(env, argv[1], "includeSchema", TLPS_ENCODE_FLAG_INCLUDE_SCHEMA, &options.flags)
            || !read_boolean(env, argv[1], "includeDefault", TLPS_ENCODE_FLAG_INCLUDE_DEFAULT, &options.flags))
        {
            napi_throw_type_error(env, NULL, "canonical flags must be boolean");
            return NULL;
        }
        {
            napi_value max_output;
            bool present = false;
            uint64_t limit = 0u;
            if (napi_has_named_property(env, argv[1], "maxOutputBytes", &present) != napi_ok)
                return NULL;
            if (present)
            {
                if (napi_get_named_property(env, argv[1], "maxOutputBytes", &max_output) != napi_ok
                    || !read_limit(env, argv[1], "maxOutputBytes", &limit))
                {
                    napi_throw_range_error(env, NULL, "maxOutputBytes must be a non-negative integer");
                    return NULL;
                }
                options.max_output_bytes = limit;
            }
        }
    }
    status = Tlps_Document_EncodeOwned(handle->document, &options, &encoded);
    if (status == TLPS_STATUS_OK)
        status = Tlps_EncodedBuffer_Data(encoded, &bytes);
    if (status == TLPS_STATUS_OK)
        status = napi_create_string_utf8(env, (const char*)bytes.data, bytes.length, &result) == napi_ok
                     ? TLPS_STATUS_OK
                     : TLPS_STATUS_INTERNAL_ERROR;
    if (encoded != NULL)
        (void)Tlps_EncodedBuffer_Release(encoded);
    return status == TLPS_STATUS_OK ? result : throw_status(env, status);
}

static napi_value canonical_with_default(napi_env env, napi_callback_info info)
{
    size_t argc = 2u, length = 0u, required = 0u;
    napi_value argv[2], external, result = NULL;
    TlpsNapiDocumentHandle* handle = NULL;
    Tlps_TextView name;
    Tlps_Status status;
    bool tagged = false;
    char* text;
    uint8_t* output;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 2u
        || napi_check_object_type_tag(env, argv[0], &tlps_napi_document_tag, &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, argv[0], "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&handle) != napi_ok || handle == NULL
        || handle->document == NULL || handle->closed
        || napi_get_value_string_utf8(env, argv[1], NULL, 0u, &length) != napi_ok || length == SIZE_MAX)
    {
        napi_throw_type_error(env, NULL, "canonicalWithDefault expects a document and name");
        return NULL;
    }
    text = (char*)malloc(length + 1u);
    if (text == NULL) return throw_status(env, TLPS_STATUS_OUT_OF_MEMORY);
    if (napi_get_value_string_utf8(env, argv[1], text, length + 1u, &length) != napi_ok)
    {
        free(text);
        return NULL;
    }
    name.data = text;
    name.length = length;
    status = Tlps_Document_EncodeWithDefault(handle->document, name, NULL, NULL, 0u, &required);
    if (status != TLPS_STATUS_OK)
    {
        free(text);
        return throw_status(env, status);
    }
    output = (uint8_t*)malloc(required == 0u ? 1u : required);
    if (output == NULL)
    {
        free(text);
        return throw_status(env, TLPS_STATUS_OUT_OF_MEMORY);
    }
    status = Tlps_Document_EncodeWithDefault(handle->document, name, NULL, output, required, &required);
    free(text);
    if (status == TLPS_STATUS_OK)
        status = napi_create_string_utf8(env, (const char*)output, required, &result) == napi_ok
                     ? TLPS_STATUS_OK : TLPS_STATUS_INTERNAL_ERROR;
    free(output);
    return status == TLPS_STATUS_OK ? result : throw_status(env, status);
}

static napi_value close_document(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], external, result;
    bool tagged = false;
    TlpsNapiDocumentHandle* handle = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || napi_check_object_type_tag(env, argv[0], &tlps_napi_document_tag, &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, argv[0], "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&handle) != napi_ok || handle == NULL)
    {
        napi_throw_type_error(env, NULL, "close expects a native document");
        return NULL;
    }
    handle->closed = 1;
    if (handle->borrowed_count == 0u)
        document_release_resources(env, handle);
    (void)napi_get_undefined(env, &result);
    return result;
}

static napi_value create_context(napi_env env, napi_callback_info info)
{
    TlpsNapiContextState* state = (TlpsNapiContextState*)calloc(1u, sizeof(*state));
    napi_value context;
    Tlps_Status status;
    (void)info;
    if (state == NULL)
    {
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    state->references = 1u;
    status = Tlps_Context_Create(NULL, &state->context);
    if (status != TLPS_STATUS_OK)
    {
        free(state);
        return throw_status(env, status);
    }
    context = make_context_object(env, state);
    tlps_napi_context_release(state);
    return context;
}

static napi_value close_context(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], external, result;
    bool tagged = false;
    TlpsNapiContextOwner* owner = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || napi_check_object_type_tag(env, argv[0], &tlps_napi_context_tag, &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, argv[0], "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&owner) != napi_ok || owner == NULL)
    {
        napi_throw_type_error(env, NULL, "close expects a native Context");
        return NULL;
    }
    if (owner->state != NULL)
    {
        tlps_napi_context_release(owner->state);
        owner->state = NULL;
    }
    (void)napi_get_undefined(env, &result);
    return result;
}

static int value_to_js(napi_env env, const Tlps_Value* value, napi_value* output, size_t depth)
{
    Tlps_ValueInfo info = {0};
    Tlps_Status status;
    if (value == NULL || depth > 512u)
        return 0;
    info.struct_size = (uint32_t)sizeof(info);
    status = Tlps_Value_GetInfo(value, &info);
    if (status != TLPS_STATUS_OK)
        return 0;
    switch (info.category)
    {
    case TLPS_VALUE_NULL:
        return napi_get_null(env, output) == napi_ok;
    case TLPS_VALUE_BOOL:
    {
        Tlps_Bool boolean = TLPS_FALSE;
        if (Tlps_Value_GetBool(value, &boolean) != TLPS_STATUS_OK)
            return 0;
        return napi_get_boolean(env, boolean != TLPS_FALSE, output) == napi_ok;
    }
    case TLPS_VALUE_STRING:
    {
        Tlps_TextView text = {0};
        if (Tlps_Value_GetString(value, &text) != TLPS_STATUS_OK)
            return 0;
        return napi_create_string_utf8(env, text.data, text.length, output) == napi_ok;
    }
    case TLPS_VALUE_NUMBER:
    {
        Tlps_TextView text = {0};
        napi_value marker, symbol, addon_exports;
        AddonState* state = NULL;
        if (napi_get_instance_data(env, (void**)&state) != napi_ok || state == NULL)
            return 0;
        if (Tlps_Value_GetNumber(value, &text) != TLPS_STATUS_OK)
            return 0;
        if (napi_get_reference_value(env, state->exports_ref, &addon_exports) != napi_ok
            || napi_get_named_property(env, addon_exports, "numberMarker", &symbol) != napi_ok
            || napi_create_object(env, &marker) != napi_ok
            || napi_create_string_utf8(env, text.data, text.length, output) != napi_ok
            || napi_set_property(env, marker, symbol, *output) != napi_ok)
            return 0;
        *output = marker;
        return 1;
    }
    case TLPS_VALUE_ARRAY:
    case TLPS_VALUE_OBJECT:
    {
        size_t length = 0u, index;
        if (Tlps_Value_Length(value, &length) != TLPS_STATUS_OK)
            return 0;
        if (info.category == TLPS_VALUE_ARRAY)
        {
            if (napi_create_array_with_length(env, length, output) != napi_ok)
                return 0;
            for (index = 0u; index < length; ++index)
            {
                const Tlps_Value* child = NULL;
                napi_value item;
                if (Tlps_Value_At(value, index, &child) != TLPS_STATUS_OK || !value_to_js(env, child, &item, depth + 1u)
                    || napi_set_element(env, *output, (uint32_t)index, item) != napi_ok)
                    return 0;
            }
        }
        else
        {
            if (napi_create_object(env, output) != napi_ok)
                return 0;
            for (index = 0u; index < length; ++index)
            {
                Tlps_TextView key = {0};
                const Tlps_Value* child = NULL;
                napi_value item;
                char* key_text;
                if (Tlps_Value_KeyAt(value, index, &key) != TLPS_STATUS_OK
                    || Tlps_Value_Field(value, key, &child) != TLPS_STATUS_OK
                    || !value_to_js(env, child, &item, depth + 1u))
                    return 0;
                key_text = (char*)malloc(key.length + 1u);
                if (key_text == NULL)
                    return 0;
                memcpy(key_text, key.data, key.length);
                key_text[key.length] = '\0';
                {
                    napi_property_descriptor property = {key_text, NULL, NULL, NULL, NULL, item, napi_default, NULL};
                    status = napi_define_properties(env, *output, 1u, &property) == napi_ok
                                 ? TLPS_STATUS_OK
                                 : TLPS_STATUS_INTERNAL_ERROR;
                }
                free(key_text);
                if (status != TLPS_STATUS_OK)
                    return 0;
            }
        }
        return 1;
    }
    default:
        return 0;
    }
}

static napi_value document_root(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], external, result;
    bool tagged = false;
    TlpsNapiDocumentHandle* handle = NULL;
    const Tlps_Value* root = NULL;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || napi_check_object_type_tag(env, argv[0], &tlps_napi_document_tag, &tagged) != napi_ok || !tagged
        || napi_get_named_property(env, argv[0], "_handle", &external) != napi_ok
        || napi_get_value_external(env, external, (void**)&handle) != napi_ok || handle == NULL
        || handle->document == NULL || handle->closed || Tlps_Document_Root(handle->document, &root) != TLPS_STATUS_OK
        || !value_to_js(env, root, &result, 0u))
    {
        napi_throw_error(env, NULL, "Unable to inspect TLPS document root");
        return NULL;
    }
    return result;
}

static napi_value version_object(napi_env env, Tlps_Version version)
{
    napi_value object, number;
    napi_create_object(env, &object);
    napi_create_uint32(env, version.major, &number);
    napi_set_named_property(env, object, "major", number);
    napi_create_uint32(env, version.minor, &number);
    napi_set_named_property(env, object, "minor", number);
    return object;
}

static napi_value abi_get_info(napi_env env, napi_callback_info info)
{
    Tlps_AbiInfo abi = {0};
    napi_value result, capabilities, number;
    (void)info;
    abi.struct_size = (uint32_t)sizeof(abi);
    if (Tlps_Abi_GetInfo(&abi) != TLPS_STATUS_OK)
    {
        napi_throw_error(env, NULL, "Unable to query TLPS ABI information");
        return NULL;
    }
    napi_create_object(env, &result);
    napi_set_named_property(env, result, "abiVersion", version_object(env, abi.abi_version));
    napi_set_named_property(env, result, "languageContract", version_object(env, abi.language_contract));
    napi_set_named_property(env, result, "publicBaseline", version_object(env, abi.public_baseline));
    napi_set_named_property(env, result, "canonicalFormat", version_object(env, abi.canonical_format));
    napi_create_object(env, &capabilities);
    napi_create_bigint_uint64(env, abi.capabilities.bits, &number);
    napi_set_named_property(env, capabilities, "bits", number);
    napi_set_named_property(env, result, "capabilities", capabilities);
    return result;
}

static napi_value initialize(napi_env env, napi_value exports)
{
    napi_value marker_description, number_marker;
    AddonState* state = (AddonState*)calloc(1u, sizeof(*state));
    if (state == NULL)
    {
        napi_throw_error(env, NULL, "Out of memory");
        return NULL;
    }
    napi_property_descriptor properties[]
        = {{"abiGetInfo", NULL, abi_get_info, NULL, NULL, NULL, napi_default, NULL},
           {"parse", NULL, parse_document, NULL, NULL, NULL, napi_default, NULL},
           {"parseCallback", NULL, parse_callback, NULL, NULL, NULL, napi_default, NULL},
           {"canonical", NULL, canonical_document, NULL, NULL, NULL, napi_default, NULL},
           {"canonicalWithDefault", NULL, canonical_with_default, NULL, NULL, NULL, napi_default, NULL},
           {"root", NULL, document_root, NULL, NULL, NULL, napi_default, NULL},
           {"close", NULL, close_document, NULL, NULL, NULL, napi_default, NULL},
           {"createContext", NULL, create_context, NULL, NULL, NULL, napi_default, NULL},
           {"closeContext", NULL, close_context, NULL, NULL, NULL, napi_default, NULL}};
    if (napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) != napi_ok)
    {
        free(state);
        return NULL;
    }
    if (napi_create_string_utf8(env, "TLPS number marker", NAPI_AUTO_LENGTH, &marker_description) != napi_ok
        || napi_create_symbol(env, marker_description, &number_marker) != napi_ok
        || napi_set_named_property(env, exports, "numberMarker", number_marker) != napi_ok
        || napi_create_reference(env, exports, 1u, &state->exports_ref) != napi_ok
        || napi_set_instance_data(env, state, addon_state_finalize, NULL) != napi_ok)
    {
        addon_state_finalize(env, state, NULL);
        return NULL;
    }
    if (tlps_napi_document_exports(env, exports) == NULL || tlps_napi_value_exports(env, exports) == NULL
        || tlps_napi_schema_exports(env, exports) == NULL || tlps_napi_diagnostic_exports(env, exports) == NULL)
        return NULL;
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
