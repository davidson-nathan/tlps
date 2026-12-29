#ifndef TLPS_PLATFORM_H
#define TLPS_PLATFORM_H

#include <stddef.h>

#if defined(_MSC_VER)
#define TLPS_ALIGNOF(type) __alignof(type)
/* The Windows CRT malloc provides 16-byte alignment on 64-bit targets. */
#if defined(_WIN64)
#define TLPS_MAX_ALIGNMENT 16u
#else
#define TLPS_MAX_ALIGNMENT 8u
#endif
#else
#define TLPS_ALIGNOF(type) _Alignof(type)
#define TLPS_MAX_ALIGNMENT TLPS_ALIGNOF(max_align_t)
#endif

#endif
