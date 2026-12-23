#include <tlps/abi.h>
#include <tlps/document.h>
#include <tlps/value.h>

#include <string.h>

typedef struct InputState
{
    const uint8_t* data;
    size_t length;
    Tlps_Bool served;
} InputState;

static Tlps_Status
read_input(void* user_data, uint8_t* destination, size_t capacity, size_t* out_length, Tlps_Bool* out_end)
{
    InputState* state = (InputState*)user_data;
    if (state->served != TLPS_FALSE)
    {
        *out_length = 0;
        *out_end = TLPS_TRUE;
        return TLPS_STATUS_OK;
    }
    if (capacity < state->length)
    {
        return TLPS_STATUS_BUFFER_TOO_SMALL;
    }
    memcpy(destination, state->data, state->length);
    *out_length = state->length;
    *out_end = TLPS_FALSE;
    state->served = TLPS_TRUE;
    return TLPS_STATUS_OK;
}

int main(void)
{
    const char source[] = "const n = 7";
    InputState state = {(const uint8_t*)source, sizeof(source) - 1, TLPS_FALSE};
    Tlps_ContextOptions options = {0};
    Tlps_Context* context = NULL;
    Tlps_Document* document = NULL;
    Tlps_DiagnosticList* diagnostics = NULL;
    Tlps_Iterator* iterator = NULL;
    Tlps_ParseOptions parse_options = {0};
    const Tlps_Value* root = NULL;

    if (Tlps_ContextOptions_Init(&options) != TLPS_STATUS_OK
        || Tlps_Context_Create(&options, &context) != TLPS_STATUS_OK
        || Tlps_ParseOptions_Init(&parse_options) != TLPS_STATUS_OK
        || Tlps_Document_ParseCallback(context, read_input, &state, &parse_options, &document, &diagnostics)
               != TLPS_STATUS_OK
        || Tlps_Document_Root(document, &root) != TLPS_STATUS_OK
        || Tlps_Value_ChildrenBegin(root, &iterator) != TLPS_STATUS_OK)
    {
        return 1;
    }
    if (Tlps_Document_Release(document) != TLPS_STATUS_OK)
    {
        return 2;
    }
    if (Tlps_Iterator_Next(iterator) != TLPS_STATUS_STALE_VIEW)
    {
        return 3;
    }
    if (Tlps_Iterator_Release(iterator) != TLPS_STATUS_OK || Tlps_Iterator_Release(iterator) == TLPS_STATUS_OK
        || Tlps_Context_Release(context) != TLPS_STATUS_OK)
    {
        return 4;
    }
    return 0;
}
