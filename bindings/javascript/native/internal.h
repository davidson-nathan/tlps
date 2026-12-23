#ifndef TLPS_NAPI_INTERNAL_H
#define TLPS_NAPI_INTERNAL_H

#include <node_api.h>
#include <tlps/document.h>
#include <tlps/schema.h>
#include <tlps/value.h>

#include <stddef.h>

typedef struct TlpsNapiContextState
{
    Tlps_Context* context;
    size_t references;
} TlpsNapiContextState;

typedef struct TlpsNapiContextOwner
{
    TlpsNapiContextState* state;
} TlpsNapiContextOwner;

typedef struct TlpsNapiDocumentHandle
{
    TlpsNapiContextState* context;
    Tlps_Document* document;
    napi_ref context_anchor;
    size_t borrowed_count;
    int closed;
} TlpsNapiDocumentHandle;

typedef enum TlpsNapiHandleKind
{
    TLPS_NAPI_VALUE = 1,
    TLPS_NAPI_SCHEMA,
    TLPS_NAPI_TYPE,
    TLPS_NAPI_DECLARATION,
    TLPS_NAPI_FIELD,
    TLPS_NAPI_ENUM_MEMBER,
    TLPS_NAPI_ITERATOR
} TlpsNapiHandleKind;

typedef struct TlpsNapiBorrowedHandle
{
    TlpsNapiHandleKind kind;
    void* pointer;
    Tlps_Iterator* iterator;
    napi_ref document_anchor;
    TlpsNapiDocumentHandle* document_native;
} TlpsNapiBorrowedHandle;

extern const napi_type_tag tlps_napi_context_tag;
extern const napi_type_tag tlps_napi_document_tag;
extern const napi_type_tag tlps_napi_handle_tags[];

void tlps_napi_context_release(TlpsNapiContextState* state);
int tlps_napi_get_document(napi_env env, napi_value value, TlpsNapiDocumentHandle** out);
int tlps_napi_get_borrowed(napi_env env, napi_value value, TlpsNapiHandleKind kind, void** out);
int tlps_napi_borrowed_document(napi_env env, napi_value value, TlpsNapiHandleKind kind, napi_value* out);
napi_value tlps_napi_wrap_borrowed(
    napi_env env, napi_value document, TlpsNapiHandleKind kind, void* pointer, Tlps_Iterator* iterator
);
napi_value tlps_napi_value_exports(napi_env env, napi_value exports);
napi_value tlps_napi_schema_exports(napi_env env, napi_value exports);
napi_value tlps_napi_document_exports(napi_env env, napi_value exports);
napi_value tlps_napi_diagnostic_exports(napi_env env, napi_value exports);

#endif
