#include "harness.hpp"

#include <cstdlib>
#include <cstddef>
#include <cstdint>
#include <iostream>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size)
{
    try
    {
        tlps::fuzz::CheckParser(data, size);
    }
    catch (const std::exception& error)
    {
        std::cerr << "parser fuzz failure: " << error.what() << '\n';
        std::abort();
    }
    return 0;
}
