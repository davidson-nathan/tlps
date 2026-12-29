#include "internal.h"

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

static volatile LONG registry_lock = 0;

void tlps_registry_lock(void)
{
    while (InterlockedExchange(&registry_lock, 1) != 0)
    {
    }
}

void tlps_registry_unlock(void)
{
    InterlockedExchange(&registry_lock, 0);
}
#else
#include <stdatomic.h>

static atomic_flag registry_lock = ATOMIC_FLAG_INIT;

void tlps_registry_lock(void)
{
    while (atomic_flag_test_and_set_explicit(&registry_lock,
                                             memory_order_acquire))
    {
    }
}

void tlps_registry_unlock(void)
{
    atomic_flag_clear_explicit(&registry_lock, memory_order_release);
}
#endif
