#include "neuralguard_agent.h"
#include "periodic_workload.h"

#include <stdint.h>

/*
 * Configurable test workload (NOT a certified hardware driver or control system).
 * Burns calibrated monotonic time so QNX scheduling, execution duration, and
 * controlled deadline-violation behavior can be measured deterministically.
 */
void ng_test_workload_busy_spin_ns(uint64_t duration_ns) {
    uint64_t start = ng_monotonic_now_ns();
    volatile uint64_t sink = 0;
    while (ng_monotonic_now_ns() - start < duration_ns) {
        for (int i = 0; i < 64; ++i) {
            sink += (uint64_t)i * 3ULL;
        }
    }
    (void)sink;
}
