#include "fuzz/harness.hpp"

#include <cstdint>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <string_view>

int main(int argc, char** argv)
{
    if (argc == 2 && std::string_view(argv[1]) == "--selftest")
    {
        try
        {
            tlps::fuzz::CheckDiscoverySelfTests();
            tlps::fuzz::CheckFailingCanonicalWriter();
            std::cout << "C++ integration corpus self-tests passed\n";
            return 0;
        }
        catch (const std::exception& error)
        {
            std::cerr << error.what() << '\n';
            return 1;
        }
    }
    if (argc != 2)
    {
        std::cerr << "usage: tlps_cpp_integration_seed_corpus <shared-seed-corpus-root>\n";
        return 2;
    }
    try
    {
        const auto seeds = tlps::fuzz::DiscoverSeeds(argv[1]);
        tlps::fuzz::CheckFailingCanonicalWriter();
        for (const auto& seed : seeds)
        {
            try
            {
                const std::string bytes = [&]
                {
                    std::ifstream input(seed.path, std::ios::binary);
                    if (!input)
                        throw std::runtime_error("cannot open corpus input");
                    return std::string(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
                }();
                const auto* data = reinterpret_cast<const std::uint8_t*>(bytes.data());
                if (seed.category == "lexer")
                    tlps::fuzz::CheckLexer(data, bytes.size());
                else if (seed.category == "parser")
                    tlps::fuzz::CheckParser(data, bytes.size());
                else
                    tlps::fuzz::CheckMarshal(data, bytes.size());
            }
            catch (const std::exception& error)
            {
                throw std::runtime_error(seed.relativePath + " [" + seed.name + "]: " + error.what());
            }
        }
        std::cout << "C++ integration corpus: " << seeds.size() << " inputs, two identical bounded runs each\n";
        return 0;
    }
    catch (const std::exception& error)
    {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
