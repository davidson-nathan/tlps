#include <tlps/abi.h>
#include <tlps/allocator.h>
#include <tlps/document.h>
#include <tlps/encode.h>
#include <tlps/schema.h>
#include <tlps/value.h>

#include <string.h>

int main(void)
{
    Tlps_AbiInfo abi = {0};
    Tlps_Version requested = {TLPS_ABI_MAJOR, TLPS_ABI_MINOR};
    Tlps_Capabilities capabilities = {0};
    Tlps_StatusInfo status_info = {0};
    Tlps_ContextOptions context_options = {0};
    Tlps_Context* context = NULL;
    Tlps_Document* document = NULL;
    Tlps_DiagnosticList* diagnostics = NULL;
    const char source[] = "const n = 12345678901234567890";
    Tlps_ByteView input = {(const uint8_t*)source, sizeof(source) - 1};
    Tlps_ParseOptions parse_options = {0};
    const Tlps_Value* value = NULL;
    Tlps_ValueInfo value_info = {0};
    Tlps_TextView number = {0};
    Tlps_EncodeOptions encode_options = {0};
    Tlps_EncodedBuffer* encoded = NULL;
    Tlps_ByteView encoded_view = {0};
    Tlps_Status status;

    abi.struct_size = sizeof(abi);
    if (Tlps_Abi_Negotiate(&requested, UINT64_C(0x1ff), &abi) != TLPS_STATUS_OK
        || abi.abi_version.major != TLPS_ABI_MAJOR || abi.public_baseline.major != 0 || abi.public_baseline.minor != 3)
    {
        return 1;
    }
    capabilities.struct_size = sizeof(capabilities);
    if (Tlps_Abi_GetCapabilities(&capabilities) != TLPS_STATUS_OK
        || (capabilities.bits & UINT64_C(0x1ff)) != UINT64_C(0x1ff))
    {
        return 2;
    }
    status_info.struct_size = sizeof(status_info);
    status = Tlps_Status_GetInfo((Tlps_Status)9999, &status_info);
    if (status == TLPS_STATUS_OK || status_info.status != (Tlps_Status)9999)
    {
        return 3;
    }
    if (Tlps_ContextOptions_Init(&context_options) != TLPS_STATUS_OK
        || Tlps_Context_Create(&context_options, &context) != TLPS_STATUS_OK
        || Tlps_ParseOptions_Init(&parse_options) != TLPS_STATUS_OK
        || Tlps_Document_ParseMemory(context, input, &parse_options, &document, &diagnostics) != TLPS_STATUS_OK
        || Tlps_Document_Value(document, (Tlps_TextView){"n", 1}, &value) != TLPS_STATUS_OK)
    {
        return 4;
    }
    value_info.struct_size = sizeof(value_info);
    if (Tlps_Value_GetInfo(value, &value_info) != TLPS_STATUS_OK
        || Tlps_Value_GetNumber(value, &number) != TLPS_STATUS_OK || number.length != 20
        || memcmp(number.data, "12345678901234567890", 20) != 0)
    {
        return 5;
    }
    encode_options.struct_size = sizeof(encode_options);
    if (Tlps_EncodeOptions_Init(&encode_options) != TLPS_STATUS_OK
        || Tlps_Document_EncodeOwned(document, &encode_options, &encoded) != TLPS_STATUS_OK
        || Tlps_EncodedBuffer_Data(encoded, &encoded_view) != TLPS_STATUS_OK || encoded_view.length == 0)
    {
        return 6;
    }
    if (Tlps_EncodedBuffer_Release(encoded) != TLPS_STATUS_OK || Tlps_Document_Release(document) != TLPS_STATUS_OK
        || Tlps_Context_Release(context) != TLPS_STATUS_OK)
    {
        return 7;
    }
    return 0;
}
