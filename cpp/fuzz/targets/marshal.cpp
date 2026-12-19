#include "harness.hpp"

#include <cstdlib>
#include <cstddef>
#include <cstdint>
#include <iostream>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size)
{
    try
    {
        tlps::fuzz::CheckMarshal(data, size);
    }
    catch (const std::exception& error)
    {
        std::cerr << "marshal fuzz failure: " << error.what() << '\n';
        std::abort();
    }
    return 0;
}
