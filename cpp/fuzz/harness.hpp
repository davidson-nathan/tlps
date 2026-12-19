#ifndef TLPS_CPP_FUZZ_HARNESS_HPP
#define TLPS_CPP_FUZZ_HARNESS_HPP

#include <filesystem>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace tlps::fuzz
{

struct Seed
{
    std::string category;
    std::string name;
    std::string relativePath;
    std::filesystem::path path;
};

std::vector<Seed> DiscoverSeeds(const std::filesystem::path& root);
void CheckLexer(const std::uint8_t* data, std::size_t size);
void CheckParser(const std::uint8_t* data, std::size_t size);
void CheckMarshal(const std::uint8_t* data, std::size_t size);
void CheckFailingCanonicalWriter();
void CheckDiscoverySelfTests();

} // namespace tlps::fuzz

#endif
