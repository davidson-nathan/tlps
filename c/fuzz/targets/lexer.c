#include "harness.h"

#include <stdio.h>
#include <stdlib.h>

int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size)
{
    if (!tlps_fuzz_check(TLPS_FUZZ_LEXER, data, size))
    {
        fprintf(stderr, "lexer fuzz classification failed\n");
        abort();
    }
    return 0;
}
