#include "internal.h"

#include <stdio.h>

static napi_value diagnostic_code_name(napi_env env, napi_callback_info info)
{
    size_t argc = 1u;
    napi_value argv[1], result;
    int32_t code;
    char text[16];
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 1u
        || napi_get_value_int32(env, argv[0], &code) != napi_ok || code < 1000 || code > 9999)
    {
        napi_throw_range_error(env, NULL, "diagnosticCodeName expects a four-digit diagnostic code");
        return NULL;
    }
    (void)snprintf(text, sizeof(text), "TLPS%04d", code);
    return napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &result) == napi_ok ? result : NULL;
}

napi_value tlps_napi_diagnostic_exports(napi_env env, napi_value exports)
{
    napi_property_descriptor property
        = {"diagnosticCodeName", NULL, diagnostic_code_name, NULL, NULL, NULL, napi_default, NULL};
    return napi_define_properties(env, exports, 1u, &property) == napi_ok ? exports : NULL;
}
