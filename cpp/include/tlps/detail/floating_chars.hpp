#ifndef TLPS_DETAIL_FLOATING_CHARS_HPP
#define TLPS_DETAIL_FLOATING_CHARS_HPP

#include <algorithm>
#include <charconv>
#include <cmath>
#include <limits>
#include <string>
#include <type_traits>
#if (defined(__APPLE__) && defined(_LIBCPP_VERSION)) || defined(TLPS_TEST_PORTABLE_FLOAT_CHARS)
#include <cerrno>
#include <cstdlib>
#include <iomanip>
#include <locale>
#include <sstream>
#if defined(__APPLE__)
#include <xlocale.h>
#else
#include <locale.h>
#endif
#endif

namespace tlps::detail
{
template <typename T> std::from_chars_result FloatingFromChars(const char* first, const char* last, T& value)
{
#if (defined(__APPLE__) && defined(_LIBCPP_VERSION)) || defined(TLPS_TEST_PORTABLE_FLOAT_CHARS)
    const std::string text(first, last);
    const locale_t locale = newlocale(LC_NUMERIC_MASK, "C", nullptr);
    if (!locale)
        return {first, std::errc::not_enough_memory};
    char* end = nullptr;
    errno = 0;
    T parsed;
    if constexpr (std::is_same_v<T, float>)
        parsed = strtof_l(text.c_str(), &end, locale);
    else if constexpr (std::is_same_v<T, double>)
        parsed = strtod_l(text.c_str(), &end, locale);
    else
        parsed = strtold_l(text.c_str(), &end, locale);
    const int error = errno;
    freelocale(locale);
    const char* position = first + (end - text.c_str());
    if (position == first)
        return {first, std::errc::invalid_argument};
    if (!std::isfinite(parsed) || (error == ERANGE && parsed == 0))
        return {position, std::errc::result_out_of_range};
    value = parsed;
    return {position, {}};
#else
    return std::from_chars(first, last, value, std::chars_format::general);
#endif
}

template <typename T> std::to_chars_result FloatingToChars(char* first, char* last, T value)
{
#if (defined(__APPLE__) && defined(_LIBCPP_VERSION)) || defined(TLPS_TEST_PORTABLE_FLOAT_CHARS)
    // Find the shortest decimal precision that round-trips to the original value.
    std::string text;
    for (int precision = 1; precision <= std::numeric_limits<T>::max_digits10; ++precision)
    {
        std::ostringstream output;
        output.imbue(std::locale::classic());
        output << std::setprecision(precision) << value;
        text = output.str();
        T parsed{};
        const auto result = FloatingFromChars(text.data(), text.data() + text.size(), parsed);
        if (result.ec == std::errc{} && parsed == value)
            break;
    }
    if (static_cast<std::size_t>(last - first) < text.size())
        return {last, std::errc::value_too_large};
    return {std::copy(text.begin(), text.end(), first), {}};
#else
    return std::to_chars(first, last, value, std::chars_format::general);
#endif
}
} // namespace tlps::detail
#endif
